#!/usr/bin/env node
/**
 * Procedural low-poly glTF test models, so tests and screenshots never depend
 * on downloaded files. Everything is built from boxes with vertex colors and
 * is deterministic (same bytes every run).
 *
 *   node scripts/test-models.mjs [--out <folder>]     (default: .shots/models-fixtures)
 *
 * Models (front = +Z, as glTF wants; 1 unit = 1 meter):
 *   hero.glb        a rigged two-legged character, 1.9 m tall, 19 bones;
 *                   clips Idle (loop), Walk and Run (with root motion forward),
 *                   Jump (one-shot), Wave
 *   critter.glb     a rigged four-legged creature; Idle, Walk, Run
 *   windmill.glb    a prop without a skeleton: the sails turn (node animation
 *                   "Spin"), two materials (one metallic)
 *   crate.gltf      a textured crate as .gltf + crate.bin + crate.png (external
 *                   buffer and texture, nearest-filtered pixel art)
 *   crate-ktx2.glb  the crate with a KTX2 texture (KHR_texture_basisu; plain
 *                   RGBA8 inside, so Basis transcoding itself is not exercised)
 *   motion-library.glb  a small animation library on the engine's humanoid
 *                   convention (src/shared/motion/skeleton.ts): Idle_Loop,
 *                   Walk_Loop, Run_Loop, Strafe_Left_Loop, Jump,
 *                   Attack_Heavy_TwoHanded, Punch_Jab, Wave
 *   stocky.glb      a short broad character on the convention names, no clips
 *   lanky.glb       a tall character with Mixamo names in an A-pose, no clips
 *   hero-meshopt.glb  the hero with every buffer meshopt-compressed
 *                   (EXT_meshopt_compression, required); needs the
 *                   "meshoptimizer" package (installed with @types/three)
 *
 * The functions are exported for tests: buildHero(), buildCritter(),
 * buildWindmill() return GLB bytes; buildCrate() returns the three files;
 * buildYard() returns GLB bytes of a small level (named parts, or one joined mesh);
 * buildHeroMeshopt() resolves to GLB bytes (null without meshoptimizer).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const FLOAT = 5126
const UNSIGNED_BYTE = 5121
const UNSIGNED_SHORT = 5123
const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963

// --- math -----------------------------------------------------------------------------

const DEG = Math.PI / 180

/** Quaternion [x, y, z, w] from XYZ Euler angles in degrees (three.js order). */
export function quatFromEuler(xd, yd, zd) {
  const x = (xd * DEG) / 2
  const y = (yd * DEG) / 2
  const z = (zd * DEG) / 2
  const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z)
  const s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z)
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ]
}

const round = (v) => Math.round(v * 1e6) / 1e6

/** sRGB hex -> linear [r, g, b] (glTF vertex colors are linear). */
function linear(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
}

// --- glTF builder ----------------------------------------------------------------------

class Gltf {
  constructor(generator = 'Foliage test models') {
    this.json = { asset: { version: '2.0', generator }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] }
    this.chunks = []
    this.length = 0
  }

  view(typed, target) {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (this.length % 4)) % 4
    if (pad) {
      this.chunks.push(new Uint8Array(pad))
      this.length += pad
    }
    const view = { buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength }
    if (target) view.target = target
    this.chunks.push(bytes.slice())
    this.length += bytes.byteLength
    this.json.bufferViews.push(view)
    return this.json.bufferViews.length - 1
  }

  accessor(typed, type, componentType, { target, minmax = false, normalized = false } = {}) {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    const accessor = { bufferView: this.view(typed, target), componentType, count: typed.length / size, type }
    if (normalized) accessor.normalized = true
    if (minmax) {
      const min = new Array(size).fill(Infinity)
      const max = new Array(size).fill(-Infinity)
      for (let i = 0; i < typed.length; i++) {
        const c = i % size
        min[c] = Math.min(min[c], typed[i])
        max[c] = Math.max(max[c], typed[i])
      }
      accessor.min = min.map(round)
      accessor.max = max.map(round)
    }
    this.json.accessors.push(accessor)
    return this.json.accessors.length - 1
  }

  node(node) {
    this.json.nodes.push(node)
    return this.json.nodes.length - 1
  }

  material(material) {
    this.json.materials.push(material)
    return this.json.materials.length - 1
  }

  binary() {
    const out = new Uint8Array(this.length)
    let offset = 0
    for (const chunk of this.chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out
  }

  /** Removes empty top-level arrays (glTF validators dislike them). */
  finish() {
    for (const key of Object.keys(this.json)) if (Array.isArray(this.json[key]) && this.json[key].length === 0) delete this.json[key]
    return this.json
  }

  glb(bin = this.binary(), buffers = [{ byteLength: bin.byteLength }]) {
    this.json.buffers = buffers
    const json = new TextEncoder().encode(JSON.stringify(this.finish()))
    const jsonPadded = Math.ceil(json.byteLength / 4) * 4
    const binPadded = Math.ceil(bin.byteLength / 4) * 4
    const total = 12 + 8 + jsonPadded + 8 + binPadded
    const out = new Uint8Array(total)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, 0x46546c67, true)
    dv.setUint32(4, 2, true)
    dv.setUint32(8, total, true)
    dv.setUint32(12, jsonPadded, true)
    dv.setUint32(16, 0x4e4f534a, true)
    out.fill(0x20, 20, 20 + jsonPadded)
    out.set(json, 20)
    const binStart = 20 + jsonPadded
    dv.setUint32(binStart, binPadded, true)
    dv.setUint32(binStart + 4, 0x004e4942, true)
    out.set(bin, binStart + 8)
    return out
  }
}

// --- geometry -------------------------------------------------------------------------

/** Box faces: normal, then the 4 corners (counter-clockwise seen from outside) as unit-cube signs. */
const FACES = [
  [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
  [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
  [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
  [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
]
const FACE_UVS = [[0, 1], [1, 1], [1, 0], [0, 0]]

/** Collects boxes into one indexed geometry: positions, normals, colors, uvs and (optional) one joint per box. */
class Boxes {
  constructor() {
    this.positions = []
    this.normals = []
    this.colors = []
    this.uvs = []
    this.joints = []
    this.indices = []
  }

  /**
   * @param center [x, y, z]  @param size [w, h, d]  @param color sRGB hex
   * @param joint bone index (skinned meshes)  @param taper top face scale (x, z), 1 = straight
   */
  box(center, size, color, joint = 0, taper = 1) {
    const [cx, cy, cz] = center
    const [hx, hy, hz] = size.map((s) => s / 2)
    const c = linear(color)
    for (const [normal, corners] of FACES) {
      const base = this.positions.length / 3
      corners.forEach(([sx, sy, sz], i) => {
        const t = sy > 0 ? taper : 1
        this.positions.push(cx + sx * hx * t, cy + sy * hy, cz + sz * hz * t)
        this.normals.push(...normal)
        this.colors.push(...c)
        this.uvs.push(...FACE_UVS[i])
        this.joints.push(joint, 0, 0, 0)
      })
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    // Tapered boxes: side normals are slightly off, close enough for flat-shaded low poly.
  }

  primitive(gltf, material, { skinned = false, colors = true, uvs = false } = {}) {
    const attributes = {
      POSITION: gltf.accessor(new Float32Array(this.positions), 'VEC3', FLOAT, { target: ARRAY_BUFFER, minmax: true }),
      NORMAL: gltf.accessor(new Float32Array(this.normals), 'VEC3', FLOAT, { target: ARRAY_BUFFER }),
    }
    if (colors) attributes.COLOR_0 = gltf.accessor(new Float32Array(this.colors), 'VEC3', FLOAT, { target: ARRAY_BUFFER })
    if (uvs) attributes.TEXCOORD_0 = gltf.accessor(new Float32Array(this.uvs), 'VEC2', FLOAT, { target: ARRAY_BUFFER })
    if (skinned) {
      attributes.JOINTS_0 = gltf.accessor(new Uint8Array(this.joints), 'VEC4', UNSIGNED_BYTE, { target: ARRAY_BUFFER })
      const weights = new Float32Array(this.joints.length)
      for (let i = 0; i < weights.length; i += 4) weights[i] = 1
      attributes.WEIGHTS_0 = gltf.accessor(weights, 'VEC4', FLOAT, { target: ARRAY_BUFFER })
    }
    const indices = gltf.accessor(new Uint16Array(this.indices), 'SCALAR', UNSIGNED_SHORT, { target: ELEMENT_ARRAY_BUFFER })
    return { attributes, indices, material }
  }
}

// --- skeletons and clips ------------------------------------------------------------------

/**
 * Builds a skinned model.
 * @param bones [{ name, parent, at: [x, y, z] relative to the parent }] (rest rotations are identity)
 * @param parts (boneWorld) => [{ bone, center (world), size, color, taper }]
 * @param clips [{ name, duration, loop, pose(t) => { boneName: { r?: [x, y, z] degrees, t?: [x, y, z] offset } } }]
 */
function skinnedModel({ name, bones, parts, clips, material }) {
  const gltf = new Gltf()
  const index = new Map(bones.map((b, i) => [b.name, i]))
  const world = []
  bones.forEach((bone, i) => {
    const parent = bone.parent ? world[index.get(bone.parent)] : [0, 0, 0]
    world[i] = [parent[0] + bone.at[0], parent[1] + bone.at[1], parent[2] + bone.at[2]]
  })
  const nodeOf = bones.map((bone) => gltf.node({ name: bone.name, translation: bone.at.map(round) }))
  bones.forEach((bone, i) => {
    const children = bones.map((b, j) => (b.parent === bone.name ? nodeOf[j] : -1)).filter((j) => j >= 0)
    if (children.length) gltf.json.nodes[nodeOf[i]].children = children
  })
  const boxes = new Boxes()
  const worldOf = (bone) => world[index.get(bone)]
  for (const part of parts(worldOf)) boxes.box(part.center, part.size, part.color, index.get(part.bone), part.taper ?? 1)
  const mat = gltf.material(material)
  gltf.json.meshes.push({ name: `${name}Body`, primitives: [boxes.primitive(gltf, mat, { skinned: true })] })
  const ibm = new Float32Array(bones.length * 16)
  bones.forEach((_, i) => {
    const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -world[i][0], -world[i][1], -world[i][2], 1]
    ibm.set(m, i * 16)
  })
  gltf.json.skins = [{ name: `${name}Skeleton`, inverseBindMatrices: gltf.accessor(ibm, 'MAT4', FLOAT), joints: nodeOf, skeleton: nodeOf[0] }]
  const meshNode = gltf.node({ name, mesh: 0, skin: 0 })
  gltf.json.scenes[0].nodes = [nodeOf[0], meshNode]
  gltf.json.scenes[0].name = name
  gltf.json.animations = clips.map((clip) => animation(gltf, clip, bones, nodeOf))
  return gltf
}

const FPS = 30

/** Samples a clip's pose function into rotation (and translation) channels for every bone it moves. */
function animation(gltf, clip, bones, nodeOf) {
  const steps = Math.max(1, Math.round(clip.duration * FPS))
  const times = new Float32Array(steps + 1)
  for (let i = 0; i <= steps; i++) times[i] = round((clip.duration * i) / steps)
  const poses = [...times].map((t) => clip.pose(t / clip.duration, t))
  const input = gltf.accessor(times, 'SCALAR', FLOAT, { minmax: true })
  const samplers = []
  const channels = []
  bones.forEach((bone, i) => {
    const moves = poses.some((p) => p[bone.name]?.r)
    const shifts = poses.some((p) => p[bone.name]?.t)
    if (moves) {
      const out = new Float32Array(times.length * 4)
      poses.forEach((p, k) => out.set(quatFromEuler(...(p[bone.name]?.r ?? [0, 0, 0])).map(round), k * 4))
      samplers.push({ input, output: gltf.accessor(out, 'VEC4', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'rotation' } })
    }
    if (shifts) {
      const out = new Float32Array(times.length * 3)
      poses.forEach((p, k) => {
        const t = p[bone.name]?.t ?? [0, 0, 0]
        out.set([bone.at[0] + t[0], bone.at[1] + t[1], bone.at[2] + t[2]].map(round), k * 3)
      })
      samplers.push({ input, output: gltf.accessor(out, 'VEC3', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'translation' } })
    }
  })
  return { name: clip.name, samplers, channels }
}

const sin = (phase) => Math.sin(phase * Math.PI * 2)
const cos = (phase) => Math.cos(phase * Math.PI * 2)

// --- the hero ------------------------------------------------------------------------------

const HERO = {
  skin: '#f1c39b',
  shirt: '#2fa7a0',
  shirtDark: '#23807a',
  pants: '#36406b',
  shoes: '#2a2230',
  hair: '#6b3f2a',
  eye: '#1b1a24',
  pack: '#e3873c',
  belt: '#c9a24a',
}

const HERO_BONES = [
  { name: 'Root', parent: null, at: [0, 0, 0] },
  { name: 'Hips', parent: 'Root', at: [0, 0.95, 0] },
  { name: 'Spine', parent: 'Hips', at: [0, 0.12, 0] },
  { name: 'Chest', parent: 'Spine', at: [0, 0.22, 0] },
  { name: 'Head', parent: 'Chest', at: [0, 0.24, 0] },
  { name: 'UpperArm.L', parent: 'Chest', at: [0.25, 0.12, 0] },
  { name: 'LowerArm.L', parent: 'UpperArm.L', at: [0, -0.3, 0] },
  { name: 'Hand.L', parent: 'LowerArm.L', at: [0, -0.27, 0] },
  { name: 'UpperArm.R', parent: 'Chest', at: [-0.25, 0.12, 0] },
  { name: 'LowerArm.R', parent: 'UpperArm.R', at: [0, -0.3, 0] },
  { name: 'Hand.R', parent: 'LowerArm.R', at: [0, -0.27, 0] },
  { name: 'UpperLeg.L', parent: 'Hips', at: [0.12, -0.05, 0] },
  { name: 'LowerLeg.L', parent: 'UpperLeg.L', at: [0, -0.43, 0] },
  { name: 'Foot.L', parent: 'LowerLeg.L', at: [0, -0.41, 0] },
  { name: 'UpperLeg.R', parent: 'Hips', at: [-0.12, -0.05, 0] },
  { name: 'LowerLeg.R', parent: 'UpperLeg.R', at: [0, -0.43, 0] },
  { name: 'Foot.R', parent: 'LowerLeg.R', at: [0, -0.41, 0] },
  { name: 'Prop.R', parent: 'Hand.R', at: [0, -0.06, 0.04] },
  { name: 'Prop.L', parent: 'Hand.L', at: [0, -0.06, 0.04] },
]

function heroParts(w) {
  const at = (bone, dx, dy, dz) => {
    const p = w(bone)
    return [p[0] + dx, p[1] + dy, p[2] + dz]
  }
  const parts = [
    { bone: 'Hips', center: at('Hips', 0, -0.02, 0), size: [0.36, 0.2, 0.22], color: HERO.pants },
    { bone: 'Hips', center: at('Hips', 0, 0.09, 0), size: [0.38, 0.05, 0.24], color: HERO.belt },
    { bone: 'Spine', center: at('Spine', 0, 0.1, 0), size: [0.38, 0.22, 0.22], color: HERO.shirtDark },
    { bone: 'Chest', center: at('Chest', 0, 0.06, 0), size: [0.44, 0.26, 0.25], color: HERO.shirt, taper: 0.92 },
    { bone: 'Chest', center: at('Chest', 0, 0.02, -0.17), size: [0.3, 0.32, 0.12], color: HERO.pack },
    { bone: 'Head', center: at('Head', 0, 0.06, 0), size: [0.12, 0.1, 0.12], color: HERO.skin },
    { bone: 'Head', center: at('Head', 0, 0.24, 0), size: [0.3, 0.3, 0.3], color: HERO.skin },
    { bone: 'Head', center: at('Head', 0, 0.4, -0.01), size: [0.33, 0.08, 0.33], color: HERO.hair },
    { bone: 'Head', center: at('Head', 0, 0.3, -0.13), size: [0.33, 0.2, 0.08], color: HERO.hair },
    { bone: 'Head', center: at('Head', 0.07, 0.26, 0.155), size: [0.05, 0.06, 0.02], color: HERO.eye },
    { bone: 'Head', center: at('Head', -0.07, 0.26, 0.155), size: [0.05, 0.06, 0.02], color: HERO.eye },
    { bone: 'Head', center: at('Head', 0, 0.2, 0.16), size: [0.05, 0.05, 0.03], color: '#e0a47c' },
  ]
  for (const side of ['L', 'R']) {
    parts.push(
      { bone: `UpperArm.${side}`, center: at(`UpperArm.${side}`, 0, -0.14, 0), size: [0.12, 0.3, 0.12], color: HERO.shirt },
      { bone: `LowerArm.${side}`, center: at(`LowerArm.${side}`, 0, -0.13, 0), size: [0.1, 0.27, 0.1], color: HERO.skin },
      { bone: `Hand.${side}`, center: at(`Hand.${side}`, 0, -0.05, 0), size: [0.11, 0.11, 0.11], color: HERO.skin },
      { bone: `UpperLeg.${side}`, center: at(`UpperLeg.${side}`, 0, -0.21, 0), size: [0.15, 0.43, 0.15], color: HERO.pants },
      { bone: `LowerLeg.${side}`, center: at(`LowerLeg.${side}`, 0, -0.2, 0), size: [0.13, 0.41, 0.13], color: HERO.pants },
      { bone: `Foot.${side}`, center: at(`Foot.${side}`, 0, -0.02, 0.05), size: [0.14, 0.08, 0.26], color: HERO.shoes },
    )
  }
  return parts
}

/** Legs and arms of a gait: `swing` degrees, phase 0..1. */
function gait(phase, swing, knee, arm, elbow) {
  const s = sin(phase)
  return {
    'UpperLeg.L': { r: [-swing * s, 0, 0] },
    'LowerLeg.L': { r: [knee * Math.max(0, sin(phase + 0.25)), 0, 0] },
    'Foot.L': { r: [swing * 0.3 * s, 0, 0] },
    'UpperLeg.R': { r: [swing * s, 0, 0] },
    'LowerLeg.R': { r: [knee * Math.max(0, sin(phase + 0.75)), 0, 0] },
    'Foot.R': { r: [-swing * 0.3 * s, 0, 0] },
    'UpperArm.L': { r: [arm * s, 0, 4] },
    'LowerArm.L': { r: [-elbow, 0, 0] },
    'UpperArm.R': { r: [-arm * s, 0, -4] },
    'LowerArm.R': { r: [-elbow, 0, 0] },
  }
}

const HERO_CLIPS = [
  {
    name: 'Idle',
    duration: 2,
    pose: (p) => ({
      Hips: { t: [0, -0.012 * (1 - cos(p)) * 0.5, 0] },
      Spine: { r: [2 * sin(p), 0, 0] },
      Chest: { r: [2.5 * sin(p), 0, 0] },
      Head: { r: [-2 * sin(p), 4 * sin(p * 0.5 + 0.1), 0] },
      'UpperArm.L': { r: [3 * sin(p), 0, 6 + 2 * sin(p)] },
      'UpperArm.R': { r: [3 * sin(p), 0, -6 - 2 * sin(p)] },
      'LowerArm.L': { r: [-8, 0, 0] },
      'LowerArm.R': { r: [-8, 0, 0] },
    }),
  },
  {
    name: 'Walk',
    duration: 1,
    pose: (p) => ({
      // Root motion: 1.4 m forward per cycle (in place unless the model plays root motion).
      Root: { t: [0, 0, 1.4 * p] },
      Hips: { t: [0, -0.03 + 0.03 * Math.abs(cos(p)), 0], r: [0, 6 * sin(p), 0] },
      Chest: { r: [3, -8 * sin(p), 0] },
      Head: { r: [-2, 4 * sin(p), 0] },
      ...gait(p, 28, 45, 26, 12),
    }),
  },
  {
    name: 'Run',
    duration: 0.6,
    pose: (p) => ({
      Root: { t: [0, 0, 2.4 * p] },
      Hips: { t: [0, -0.08 + 0.07 * Math.abs(cos(p)), 0], r: [0, 9 * sin(p), 0] },
      Spine: { r: [12, 0, 0] },
      Chest: { r: [4, -12 * sin(p), 0] },
      Head: { r: [-12, 5 * sin(p), 0] },
      ...gait(p, 52, 95, 48, 70),
    }),
  },
  {
    name: 'Jump',
    duration: 0.9,
    pose: (p) => {
      // Crouch (0-0.25), leap (0.25-0.75), land (0.75-1).
      const crouch = p < 0.25 ? sin(p) : p > 0.75 ? sin((p - 0.75) * 2) * 0.8 : 0
      const air = p >= 0.25 && p <= 0.75 ? Math.sin(((p - 0.25) / 0.5) * Math.PI) : 0
      return {
        Hips: { t: [0, -0.22 * crouch + 0.55 * air, 0] },
        Spine: { r: [18 * crouch + 6 * air, 0, 0] },
        Head: { r: [-10 * crouch, 0, 0] },
        'UpperLeg.L': { r: [-55 * crouch - 35 * air, 0, 0] },
        'LowerLeg.L': { r: [95 * crouch + 70 * air, 0, 0] },
        'Foot.L': { r: [-38 * crouch - 20 * air, 0, 0] },
        'UpperLeg.R': { r: [-55 * crouch - 20 * air, 0, 0] },
        'LowerLeg.R': { r: [95 * crouch + 45 * air, 0, 0] },
        'Foot.R': { r: [-38 * crouch - 20 * air, 0, 0] },
        'UpperArm.L': { r: [-30 * crouch - 150 * air, 0, 10], },
        'UpperArm.R': { r: [-30 * crouch - 150 * air, 0, -10] },
        'LowerArm.L': { r: [-20 * air, 0, 0] },
        'LowerArm.R': { r: [-20 * air, 0, 0] },
      }
    },
  },
  {
    name: 'Wave',
    duration: 1.2,
    pose: (p) => ({
      Chest: { r: [0, 6, 2] },
      Head: { r: [0, 8, -4] },
      'UpperArm.R': { r: [0, 0, -150] },
      'LowerArm.R': { r: [0, 0, -25 + 30 * sin(p * 2)] },
      'UpperArm.L': { r: [0, 0, 6] },
      'LowerArm.L': { r: [-8, 0, 0] },
    }),
  },
]

/** The rigged two-legged character (GLB bytes). */
export function buildHero() {
  return heroGltf().glb()
}

function heroGltf() {
  return skinnedModel({
    name: 'Hero',
    bones: HERO_BONES,
    parts: heroParts,
    clips: HERO_CLIPS,
    material: { name: 'HeroColors', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 } },
  })
}

const COMPONENT_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

/**
 * The hero with every buffer view meshopt-compressed (EXT_meshopt_compression,
 * required): buffer 0 (the GLB chunk) holds the compressed data, buffer 1 is
 * the uncompressed layout without data. Null when meshoptimizer is missing.
 */
export async function buildHeroMeshopt() {
  let MeshoptEncoder
  try {
    ;({ MeshoptEncoder } = await import('meshoptimizer/encoder'))
  } catch {
    return null
  }
  await MeshoptEncoder.ready
  const gltf = heroGltf()
  const raw = gltf.binary()
  const parts = []
  let length = 0
  gltf.json.bufferViews.forEach((view, index) => {
    const accessor = gltf.json.accessors.find((a) => a.bufferView === index)
    const stride = COMPONENT_SIZE[accessor.componentType] * TYPE_SIZE[accessor.type]
    const indices = view.target === ELEMENT_ARRAY_BUFFER
    const mode = indices ? 'TRIANGLES' : 'ATTRIBUTES'
    // ATTRIBUTES strides must be multiples of 4; every attribute here is 4, 8, 12, 16 or 64 bytes.
    const source = raw.subarray(view.byteOffset, view.byteOffset + view.byteLength)
    const encoded = MeshoptEncoder.encodeGltfBuffer(source, accessor.count, stride, mode)
    const pad = (4 - (length % 4)) % 4
    if (pad) {
      parts.push(new Uint8Array(pad))
      length += pad
    }
    view.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: length, byteLength: encoded.byteLength, byteStride: stride, count: accessor.count, mode } }
    view.buffer = 1
    parts.push(encoded)
    length += encoded.byteLength
  })
  const bin = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    bin.set(part, offset)
    offset += part.byteLength
  }
  gltf.json.extensionsUsed = ['EXT_meshopt_compression']
  gltf.json.extensionsRequired = ['EXT_meshopt_compression']
  gltf.json.asset.generator += ' (meshopt)'
  return gltf.glb(bin, [{ byteLength: bin.byteLength }, { byteLength: raw.byteLength, extensions: { EXT_meshopt_compression: { fallback: true } } }])
}

// --- the critter ------------------------------------------------------------------------------

const CRITTER = { fur: '#d8743a', light: '#f3d3a8', dark: '#3b2a26', nose: '#2a1d1f' }

const CRITTER_BONES = [
  { name: 'Root', parent: null, at: [0, 0, 0] },
  { name: 'Body', parent: 'Root', at: [0, 0.52, -0.05] },
  { name: 'Chest', parent: 'Body', at: [0, 0.03, 0.25] },
  { name: 'Neck', parent: 'Chest', at: [0, 0.1, 0.1] },
  { name: 'Head', parent: 'Neck', at: [0, 0.12, 0.06] },
  { name: 'Tail', parent: 'Body', at: [0, 0.08, -0.3] },
  { name: 'TailTip', parent: 'Tail', at: [0, 0.06, -0.2] },
  { name: 'FrontLeg.L', parent: 'Chest', at: [0.12, -0.08, 0] },
  { name: 'FrontPaw.L', parent: 'FrontLeg.L', at: [0, -0.22, 0] },
  { name: 'FrontLeg.R', parent: 'Chest', at: [-0.12, -0.08, 0] },
  { name: 'FrontPaw.R', parent: 'FrontLeg.R', at: [0, -0.22, 0] },
  { name: 'BackLeg.L', parent: 'Body', at: [0.12, -0.06, -0.22] },
  { name: 'BackPaw.L', parent: 'BackLeg.L', at: [0, -0.22, 0] },
  { name: 'BackLeg.R', parent: 'Body', at: [-0.12, -0.06, -0.22] },
  { name: 'BackPaw.R', parent: 'BackLeg.R', at: [0, -0.22, 0] },
]

function critterParts(w) {
  const at = (bone, dx, dy, dz) => {
    const p = w(bone)
    return [p[0] + dx, p[1] + dy, p[2] + dz]
  }
  const parts = [
    { bone: 'Body', center: at('Body', 0, 0, -0.08), size: [0.3, 0.26, 0.4], color: CRITTER.fur },
    { bone: 'Chest', center: at('Chest', 0, 0, 0), size: [0.32, 0.28, 0.24], color: CRITTER.fur },
    { bone: 'Chest', center: at('Chest', 0, -0.05, 0.1), size: [0.2, 0.18, 0.08], color: CRITTER.light },
    { bone: 'Neck', center: at('Neck', 0, 0.04, 0.02), size: [0.14, 0.14, 0.14], color: CRITTER.fur },
    { bone: 'Head', center: at('Head', 0, 0.04, 0.04), size: [0.26, 0.22, 0.24], color: CRITTER.fur },
    { bone: 'Head', center: at('Head', 0, -0.01, 0.2), size: [0.13, 0.1, 0.12], color: CRITTER.light },
    { bone: 'Head', center: at('Head', 0, 0.02, 0.27), size: [0.05, 0.04, 0.03], color: CRITTER.nose },
    { bone: 'Head', center: at('Head', 0.07, 0.08, 0.165), size: [0.04, 0.05, 0.02], color: CRITTER.dark },
    { bone: 'Head', center: at('Head', -0.07, 0.08, 0.165), size: [0.04, 0.05, 0.02], color: CRITTER.dark },
    { bone: 'Head', center: at('Head', 0.08, 0.2, 0.02), size: [0.07, 0.12, 0.05], color: CRITTER.dark, taper: 0.4 },
    { bone: 'Head', center: at('Head', -0.08, 0.2, 0.02), size: [0.07, 0.12, 0.05], color: CRITTER.dark, taper: 0.4 },
    { bone: 'Tail', center: at('Tail', 0, 0.03, -0.1), size: [0.1, 0.1, 0.22], color: CRITTER.fur },
    { bone: 'TailTip', center: at('TailTip', 0, 0.02, -0.09), size: [0.1, 0.1, 0.18], color: CRITTER.light },
  ]
  for (const side of ['L', 'R']) {
    for (const end of ['Front', 'Back']) {
      parts.push(
        { bone: `${end}Leg.${side}`, center: at(`${end}Leg.${side}`, 0, -0.1, 0), size: [0.09, 0.22, 0.1], color: CRITTER.fur },
        { bone: `${end}Paw.${side}`, center: at(`${end}Paw.${side}`, 0, -0.1, 0.02), size: [0.08, 0.2, 0.1], color: CRITTER.dark },
      )
    }
  }
  return parts
}

function legs(p, swing, bend) {
  // Diagonal pairs move together (walk); front-left with back-right.
  const a = sin(p)
  const b = sin(p + 0.5)
  return {
    'FrontLeg.L': { r: [-swing * a, 0, 0] },
    'FrontPaw.L': { r: [-bend * Math.max(0, sin(p + 0.25)), 0, 0] },
    'BackLeg.R': { r: [-swing * a, 0, 0] },
    'BackPaw.R': { r: [bend * Math.max(0, sin(p + 0.25)), 0, 0] },
    'FrontLeg.R': { r: [-swing * b, 0, 0] },
    'FrontPaw.R': { r: [-bend * Math.max(0, sin(p + 0.75)), 0, 0] },
    'BackLeg.L': { r: [-swing * b, 0, 0] },
    'BackPaw.L': { r: [bend * Math.max(0, sin(p + 0.75)), 0, 0] },
  }
}

const CRITTER_CLIPS = [
  {
    name: 'Idle',
    duration: 1.6,
    pose: (p) => ({
      Body: { t: [0, 0.008 * sin(p), 0] },
      Neck: { r: [-4 + 3 * sin(p), 0, 0] },
      Head: { r: [0, 10 * sin(p * 0.5), 4 * sin(p)] },
      Tail: { r: [20, 25 * sin(p * 2), 0] },
      TailTip: { r: [10, 20 * sin(p * 2 - 0.15), 0] },
    }),
  },
  {
    name: 'Walk',
    duration: 0.8,
    pose: (p) => ({
      Root: { t: [0, 0, 0.9 * p] },
      Body: { t: [0, 0.015 * Math.abs(sin(p)), 0], r: [0, 0, 3 * sin(p)] },
      Head: { r: [3 * sin(p * 2), 0, 0] },
      Tail: { r: [15, 12 * sin(p), 0] },
      ...legs(p, 25, 35),
    }),
  },
  {
    name: 'Run',
    duration: 0.45,
    pose: (p) => ({
      Root: { t: [0, 0, 2.2 * p] },
      Body: { t: [0, 0.06 * Math.abs(sin(p)), 0], r: [8 * sin(p), 0, 0] },
      Chest: { r: [-6 * sin(p), 0, 0] },
      Head: { r: [6 * sin(p), 0, 0] },
      Tail: { r: [-10 + 10 * sin(p), 0, 0] },
      // Gallop: front legs together, back legs together, half a cycle apart.
      'FrontLeg.L': { r: [-45 * sin(p), 0, 0] },
      'FrontLeg.R': { r: [-45 * sin(p + 0.08), 0, 0] },
      'BackLeg.L': { r: [45 * sin(p), 0, 0] },
      'BackLeg.R': { r: [45 * sin(p + 0.08), 0, 0] },
      'FrontPaw.L': { r: [-50 * Math.max(0, sin(p + 0.25)), 0, 0] },
      'FrontPaw.R': { r: [-50 * Math.max(0, sin(p + 0.33)), 0, 0] },
      'BackPaw.L': { r: [50 * Math.max(0, sin(p + 0.75)), 0, 0] },
      'BackPaw.R': { r: [50 * Math.max(0, sin(p + 0.83)), 0, 0] },
    }),
  },
]

/** The rigged four-legged creature (GLB bytes). */
export function buildCritter() {
  return skinnedModel({
    name: 'Critter',
    bones: CRITTER_BONES,
    parts: critterParts,
    clips: CRITTER_CLIPS,
    material: { name: 'CritterFur', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } },
  }).glb()
}

// --- the windmill (no skeleton) ------------------------------------------------------------------

/** A prop with node animation and two materials (GLB bytes). */
export function buildWindmill() {
  const gltf = new Gltf()
  const wood = gltf.material({ name: 'Wood', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } })
  const metal = gltf.material({ name: 'Metal', pbrMetallicRoughness: { baseColorFactor: [0.75, 0.72, 0.68, 1], metallicFactor: 0.8, roughnessFactor: 0.35 } })

  const tower = new Boxes()
  tower.box([0, 0.15, 0], [1.6, 0.3, 1.6], '#6d6a66')
  tower.box([0, 1.6, 0], [1.2, 2.6, 1.2], '#e9dcc3', 0, 0.7)
  tower.box([0, 3.15, 0], [1.0, 0.5, 1.0], '#a2402f', 0, 0.35)
  tower.box([0, 0.75, 0.6], [0.4, 0.7, 0.05], '#5a3b25')
  tower.box([0.4, 1.9, 0.43], [0.22, 0.26, 0.04], '#3f5f7a')
  tower.box([-0.4, 1.9, 0.43], [0.22, 0.26, 0.04], '#3f5f7a')
  gltf.json.meshes.push({ name: 'Tower', primitives: [tower.primitive(gltf, wood)] })

  const hub = new Boxes()
  hub.box([0, 0, 0], [0.24, 0.24, 0.3], '#ffffff')
  const sails = new Boxes()
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    const dx = Math.cos(a)
    const dy = Math.sin(a)
    const len = 1.35
    const horizontal = i % 2 === 0
    sails.box([dx * (len / 2 + 0.1), dy * (len / 2 + 0.1), 0.02], horizontal ? [len, 0.08, 0.06] : [0.08, len, 0.06], '#5a3b25')
    sails.box([dx * (len / 2 + 0.25) - dy * 0.15, dy * (len / 2 + 0.25) + dx * 0.15, 0.05], horizontal ? [len - 0.3, 0.28, 0.02] : [0.28, len - 0.3, 0.02], '#f4efe4')
  }
  gltf.json.meshes.push({ name: 'Hub', primitives: [hub.primitive(gltf, metal, { colors: false })] })
  gltf.json.meshes.push({ name: 'Sails', primitives: [sails.primitive(gltf, wood)] })

  const towerNode = gltf.node({ name: 'Tower', mesh: 0 })
  const sailsNode = gltf.node({ name: 'Sails', mesh: 2 })
  const rotor = gltf.node({ name: 'Rotor', translation: [0, 2.55, 0.72], mesh: 1, children: [sailsNode] })
  const root = gltf.node({ name: 'Windmill', children: [towerNode, rotor] })
  gltf.json.scenes[0].nodes = [root]

  const steps = 48
  const times = new Float32Array(steps + 1)
  const rotations = new Float32Array((steps + 1) * 4)
  for (let i = 0; i <= steps; i++) {
    times[i] = round((4 * i) / steps)
    rotations.set(quatFromEuler(0, 0, (-360 * i) / steps).map(round), i * 4)
  }
  const input = gltf.accessor(times, 'SCALAR', FLOAT, { minmax: true })
  const output = gltf.accessor(rotations, 'VEC4', FLOAT)
  gltf.json.animations = [{ name: 'Spin', samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: rotor, path: 'rotation' } }] }]
  return gltf.glb()
}

// --- the crate (.gltf with an external buffer and texture) ----------------------------------------

/**
 * A small level: the ground with flat tiles, four crates (three alike), a stacked tower and a hut. `joined`: all
 * of it in one mesh with two materials (as a script that joins everything makes it); otherwise named parts, the
 * crates in a Props group.
 */
export function buildYard({ joined = false } = {}) {
  const gltf = new Gltf()
  const paint = gltf.material({ name: 'Paint', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 } })
  const steel = gltf.material({ name: 'Steel', pbrMetallicRoughness: { baseColorFactor: [0.6, 0.65, 0.7, 1], metallicFactor: 0.7, roughnessFactor: 0.4 } })
  const ground = (m) => {
    m.box([0, -0.2, 0], [30, 0.4, 30], '#6f7f5a')
    for (const [x, z] of [[-6, 0], [-3, 0], [3, 0], [6, 0]]) m.box([x, 0.02, z], [2, 0.04, 2], '#8a8f86')
  }
  const CRATES = [[-9, 7, 1.6], [2, 9, 1.6], [9, -6, 1.6], [-4, -9, 2.4]]
  const crate = (m, x, z, size) => {
    m.box([x, size / 2, z], [size, size, size], '#a8743f')
    m.box([x, size + 0.05, z], [size * 0.9, 0.1, size * 0.9], '#7b5230')
  }
  const tower = (m) => {
    m.box([10, 2, 10], [2, 4, 2], '#8d97a1')
    m.box([10, 5.5, 10], [1.4, 3, 1.4], '#8d97a1')
  }
  const lamp = (m) => m.box([10, 7.4, 10], [0.5, 0.8, 0.5], '#ffffff')
  const hut = (m) => {
    m.box([-9, 1.25, -9], [4, 2.5, 3], '#d8cbb0')
    m.box([-9, 2.9, -9], [4.4, 0.8, 3.4], '#8f3f33', 0, 0.4)
  }
  if (joined) {
    const a = new Boxes()
    const b = new Boxes()
    ground(a)
    for (const [x, z, size] of CRATES) crate(a, x, z, size)
    tower(a)
    hut(a)
    lamp(b)
    gltf.json.meshes.push({ name: 'Yard', primitives: [a.primitive(gltf, paint), b.primitive(gltf, steel, { colors: false })] })
    gltf.json.scenes[0].nodes.push(gltf.node({ name: 'Yard', mesh: 0 }))
    return gltf.glb()
  }
  const mesh = (name, ...primitives) => gltf.json.meshes.push({ name, primitives }) - 1
  const part = (name, fill, extra = {}) => {
    const m = new Boxes()
    fill(m)
    return gltf.node({ name, mesh: mesh(name, m.primitive(gltf, paint)), ...extra })
  }
  const nodes = [part('Ground', ground)]
  const crates = CRATES.map(([x, z, size], i) => part(i ? `Crate.00${i}` : 'Crate', (m) => crate(m, 0, 0, size), { translation: [x, 0, z] }))
  nodes.push(gltf.node({ name: 'Props', children: crates }))
  const body = new Boxes()
  tower(body)
  const light = new Boxes()
  lamp(light)
  nodes.push(gltf.node({ name: 'Radio_Tower', mesh: mesh('Tower', body.primitive(gltf, paint), light.primitive(gltf, steel, { colors: false })) }))
  nodes.push(part('Hut', hut))
  gltf.json.scenes[0].nodes.push(gltf.node({ name: 'Yard', children: nodes }))
  return gltf.glb()
}

function crc32(bytes) {
  let crc = ~0
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

/** Minimal RGBA PNG encoder. */
export function encodePng(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const header = new Uint8Array(13)
  const hv = new DataView(header.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8)
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

/** 16 x 16 pixel-art planks with a frame, as RGBA (rows top to bottom). */
function crateRgba() {
  const size = 16
  const rgba = new Uint8Array(size * size * 4)
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
  const frame = hex('#6b4423')
  const plankA = hex('#b9814a')
  const plankB = hex('#a8733f')
  const gap = hex('#7a4f2b')
  const nail = hex('#d9d2c0')
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let c
      if (x < 2 || y < 2 || x > 13 || y > 13) c = frame
      else if (x === y || x === y + 1) c = frame
      else if (y % 4 === 1) c = gap
      else c = (Math.floor(y / 4) % 2 ? plankA : plankB)
      if ((x === 1 || x === 14) && (y === 1 || y === 14)) c = nail
      rgba.set([...c, 255], (y * size + x) * 4)
    }
  }
  return rgba
}

const crateTexture = () => encodePng(16, 16, crateRgba())

/** The crate as { 'crate.gltf': text, 'crate.bin': bytes, 'crate.png': bytes }. */
export function buildCrate() {
  const gltf = new Gltf()
  const boxes = new Boxes()
  boxes.box([0, 0.5, 0], [1, 1, 1], '#ffffff')
  gltf.json.images = [{ uri: 'crate.png', mimeType: 'image/png' }]
  gltf.json.samplers = [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }]
  gltf.json.textures = [{ source: 0, sampler: 0 }]
  const material = gltf.material({ name: 'Crate', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } })
  gltf.json.meshes.push({ name: 'Crate', primitives: [boxes.primitive(gltf, material, { colors: false, uvs: true })] })
  gltf.json.scenes[0].nodes = [gltf.node({ name: 'Crate', mesh: 0 })]
  const bin = gltf.binary()
  gltf.json.buffers = [{ uri: 'crate.bin', byteLength: bin.byteLength }]
  return { 'crate.gltf': JSON.stringify(gltf.finish(), null, 2) + '\n', 'crate.bin': bin, 'crate.png': crateTexture() }
}

/**
 * The crate as one .glb whose texture is KTX2 (KHR_texture_basisu, required).
 * The KTX2 holds plain RGBA8 (three's KTX2Exporter), not Basis-compressed
 * data: it exercises the KTX2 loading path but not Basis transcoding.
 */
export async function buildCrateKtx2() {
  const { DataTexture, RGBAFormat, UnsignedByteType, SRGBColorSpace } = await import('three')
  const { KTX2Exporter } = await import('three/addons/exporters/KTX2Exporter.js')
  const texture = new DataTexture(crateRgba(), 16, 16, RGBAFormat, UnsignedByteType)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true
  const ktx2 = new Uint8Array(await new KTX2Exporter().parse(texture))
  const gltf = new Gltf()
  const boxes = new Boxes()
  boxes.box([0, 0.5, 0], [1, 1, 1], '#ffffff')
  const image = gltf.view(ktx2)
  gltf.json.images = [{ bufferView: image, mimeType: 'image/ktx2' }]
  gltf.json.samplers = [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }]
  gltf.json.textures = [{ sampler: 0, extensions: { KHR_texture_basisu: { source: 0 } } }]
  const material = gltf.material({ name: 'CrateKTX2', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } })
  gltf.json.meshes.push({ name: 'Crate', primitives: [boxes.primitive(gltf, material, { colors: false, uvs: true })] })
  gltf.json.scenes[0].nodes = [gltf.node({ name: 'Crate', mesh: 0 })]
  gltf.json.extensionsUsed = ['KHR_texture_basisu']
  gltf.json.extensionsRequired = ['KHR_texture_basisu']
  return gltf.glb()
}

// --- shared motion: a procedural library and differently built characters ----------------------

/**
 * Humanoids for the shared-motion tests. Bones have identity rest rotations
 * (like the hero); the body is boxes, and limbs that are not axis-aligned
 * (A-pose arms) are a row of small cubes. `names` maps the engine's
 * convention slots (src/shared/motion/skeleton.ts) to this model's bone names.
 */
function humanoid({ name, names, height = 1.8, hip = 0.92, shoulders = 0.19, hips = 0.09, arms = 'T', armLength = 0.55, colors, clips = [], root = true }) {
  const k = height / 1.8
  const torso = (height - hip - 0.3 * k) / 3
  const dir = arms === 'A' ? [Math.SQRT1_2, -Math.SQRT1_2, 0] : [1, 0, 0]
  const upper = armLength * 0.5
  const fore = armLength * 0.5
  const leg = hip - 0.1 * k
  const thighLen = leg * 0.5
  const shinLen = leg * 0.5
  const n = (slot) => names[slot]
  const bones = []
  if (root) bones.push({ name: n('root'), parent: null, at: [0, 0, 0] })
  bones.push(
    { name: n('pelvis'), parent: root ? n('root') : null, at: [0, hip, 0] },
    { name: n('spine_01'), parent: n('pelvis'), at: [0, torso * 0.6, 0] },
    { name: n('spine_02'), parent: n('spine_01'), at: [0, torso, 0] },
    { name: n('spine_03'), parent: n('spine_02'), at: [0, torso, 0] },
    { name: n('neck_01'), parent: n('spine_03'), at: [0, torso * 1.1, 0] },
    { name: n('Head'), parent: n('neck_01'), at: [0, 0.09 * k, 0] },
  )
  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    const d = [dir[0] * sx, dir[1], 0]
    bones.push(
      { name: n(`clavicle_${side}`), parent: n('spine_03'), at: [0.04 * sx * k, torso * 0.9, 0] },
      { name: n(`upperarm_${side}`), parent: n(`clavicle_${side}`), at: [(shoulders - 0.04 * k) * sx, 0, 0] },
      { name: n(`lowerarm_${side}`), parent: n(`upperarm_${side}`), at: d.map((v) => v * upper) },
      { name: n(`hand_${side}`), parent: n(`lowerarm_${side}`), at: d.map((v) => v * fore) },
      { name: n(`thigh_${side}`), parent: n('pelvis'), at: [hips * sx, -0.04 * k, 0] },
      { name: n(`calf_${side}`), parent: n(`thigh_${side}`), at: [0, -thighLen, 0] },
      { name: n(`foot_${side}`), parent: n(`calf_${side}`), at: [0, -shinLen + 0.04 * k, 0] },
      { name: n(`ball_${side}`), parent: n(`foot_${side}`), at: [0, -0.07 * k, 0.12 * k] },
    )
  }
  const parts = (w) => {
    const p = (slot) => w(n(slot))
    const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2)
    const out = []
    const seg = (slotA, slotB, thick, color, bone = slotA) => {
      const a = p(slotA)
      const b = p(slotB)
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      const aligned = [0, 1, 2].filter((i) => Math.abs(b[i] - a[i]) > 1e-6).length <= 1
      if (aligned) {
        const size = [0, 1, 2].map((i) => Math.max(thick, Math.abs(b[i] - a[i])))
        out.push({ bone: n(bone), center: mid(a, b), size, color })
        return
      }
      const steps = Math.max(1, Math.round(len / (thick * 0.8)))
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps
        out.push({ bone: n(bone), center: a.map((v, j) => v + (b[j] - v) * t), size: [thick, thick, thick], color })
      }
    }
    out.push({ bone: n('pelvis'), center: p('pelvis'), size: [hips * 2 + 0.14 * k, 0.16 * k, 0.2 * k], color: colors.legs })
    seg('spine_01', 'spine_02', 0.24 * k, colors.body)
    out.push({ bone: n('spine_02'), center: mid(p('spine_02'), p('spine_03')), size: [shoulders * 1.5, torso, 0.22 * k], color: colors.body })
    out.push({ bone: n('spine_03'), center: mid(p('spine_03'), p('neck_01')), size: [shoulders * 2 + 0.04 * k, torso * 1.1, 0.24 * k], color: colors.body })
    out.push({ bone: n('neck_01'), center: mid(p('neck_01'), p('Head')), size: [0.1 * k, 0.09 * k, 0.1 * k], color: colors.skin })
    const head = p('Head')
    out.push({ bone: n('Head'), center: [head[0], head[1] + 0.12 * k, head[2]], size: [0.24 * k, 0.26 * k, 0.26 * k], color: colors.skin })
    out.push({ bone: n('Head'), center: [head[0] + 0.05 * k, head[1] + 0.14 * k, head[2] + 0.13 * k], size: [0.04 * k, 0.05 * k, 0.02 * k], color: '#1b1a24' })
    out.push({ bone: n('Head'), center: [head[0] - 0.05 * k, head[1] + 0.14 * k, head[2] + 0.13 * k], size: [0.04 * k, 0.05 * k, 0.02 * k], color: '#1b1a24' })
    for (const side of ['l', 'r']) {
      seg(`upperarm_${side}`, `lowerarm_${side}`, 0.1 * k, colors.body)
      seg(`lowerarm_${side}`, `hand_${side}`, 0.085 * k, colors.skin)
      const h = p(`hand_${side}`)
      const d = [dir[0] * (side === 'l' ? 1 : -1), dir[1], 0]
      out.push({ bone: n(`hand_${side}`), center: h.map((v, i) => v + d[i] * 0.05 * k), size: [0.09 * k, 0.09 * k, 0.09 * k], color: colors.skin })
      seg(`thigh_${side}`, `calf_${side}`, 0.14 * k, colors.legs)
      seg(`calf_${side}`, `foot_${side}`, 0.12 * k, colors.legs)
      const f = p(`foot_${side}`)
      out.push({ bone: n(`foot_${side}`), center: [f[0], f[1] - 0.04 * k, f[2] + 0.04 * k], size: [0.12 * k, 0.07 * k, 0.24 * k], color: colors.shoes })
    }
    return out
  }
  return skinnedModel({ name, bones, parts, clips, material: { name: `${name}Mat`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 } } })
}

/** The engine's convention names (src/shared/motion/skeleton.ts). */
const CONVENTION = Object.fromEntries(
  ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => ['clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'].map((b) => `${b}_${s}`))].map((x) => [x, x]),
)
const MIXAMO_PART = { clavicle: 'Shoulder', upperarm: 'Arm', lowerarm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', calf: 'Leg', foot: 'Foot', ball: 'ToeBase' }
const MIXAMO = {
  pelvis: 'mixamorig:Hips',
  spine_01: 'mixamorig:Spine',
  spine_02: 'mixamorig:Spine1',
  spine_03: 'mixamorig:Spine2',
  neck_01: 'mixamorig:Neck',
  Head: 'mixamorig:Head',
  ...Object.fromEntries(['l', 'r'].flatMap((s) => Object.entries(MIXAMO_PART).map(([b, m]) => [`${b}_${s}`, `mixamorig:${s === 'l' ? 'Left' : 'Right'}${m}`]))),
}

/** Arms down from the T-pose (degrees about Z) plus a forward swing (about X). */
const armsDown = (swingL = 0, swingR = 0, down = 72, elbow = 0) => ({
  upperarm_l: { r: [swingL, 0, -down] },
  upperarm_r: { r: [swingR, 0, down] },
  lowerarm_l: { r: [0, -elbow, 0] },
  lowerarm_r: { r: [0, elbow, 0] },
})

const strideLegs = (p, swing, knee) => ({
  thigh_l: { r: [-swing * sin(p), 0, 0] },
  calf_l: { r: [knee * Math.max(0, sin(p + 0.25)), 0, 0] },
  foot_l: { r: [swing * 0.25 * sin(p), 0, 0] },
  thigh_r: { r: [swing * sin(p), 0, 0] },
  calf_r: { r: [knee * Math.max(0, sin(p + 0.75)), 0, 0] },
  foot_r: { r: [-swing * 0.25 * sin(p), 0, 0] },
})

const ease = (a, b, t) => a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t))))

/** Clips of the procedural motion library (convention slot names). */
const LIBRARY_CLIPS = [
  {
    name: 'Idle_Loop',
    duration: 2.4,
    pose: (p) => ({
      pelvis: { t: [0, -0.01 * (1 - cos(p)) * 0.5, 0] },
      spine_02: { r: [1.5 * sin(p), 0, 0] },
      spine_03: { r: [2 * sin(p), 0, 0] },
      Head: { r: [-1.5 * sin(p), 3 * sin(p * 0.5), 0] },
      ...armsDown(3 * sin(p), 3 * sin(p), 74 + 2 * sin(p), 8),
    }),
  },
  {
    name: 'Walk_Loop',
    duration: 1.1,
    pose: (p) => ({
      pelvis: { t: [0, -0.025 + 0.025 * Math.abs(cos(p)), 0], r: [0, 5 * sin(p), 0] },
      spine_03: { r: [2, -7 * sin(p), 0] },
      ...strideLegs(p, 26, 42),
      ...armsDown(24 * sin(p), -24 * sin(p), 76, 12),
    }),
  },
  {
    name: 'Run_Loop',
    duration: 0.66,
    pose: (p) => ({
      pelvis: { t: [0, -0.07 + 0.06 * Math.abs(cos(p)), 0], r: [0, 8 * sin(p), 0] },
      spine_01: { r: [10, 0, 0] },
      spine_03: { r: [4, -11 * sin(p), 0] },
      Head: { r: [-10, 0, 0] },
      ...strideLegs(p, 48, 95),
      ...armsDown(45 * sin(p), -45 * sin(p), 70, 70),
    }),
  },
  {
    name: 'Strafe_Left_Loop',
    duration: 0.9,
    pose: (p) => ({
      pelvis: { t: [0, -0.02 + 0.02 * Math.abs(cos(p)), 0] },
      thigh_l: { r: [0, 0, 14 * Math.max(0, sin(p))] },
      thigh_r: { r: [0, 0, 10 * Math.max(0, -sin(p))] },
      calf_l: { r: [20 * Math.max(0, sin(p)), 0, 0] },
      calf_r: { r: [20 * Math.max(0, -sin(p)), 0, 0] },
      ...armsDown(0, 0, 74, 10),
    }),
  },
  {
    name: 'Jump',
    duration: 1.0,
    pose: (p) => {
      const crouch = p < 0.25 ? sin(p) : p > 0.75 ? sin((p - 0.75) * 2) * 0.8 : 0
      const air = p >= 0.25 && p <= 0.75 ? Math.sin(((p - 0.25) / 0.5) * Math.PI) : 0
      return {
        pelvis: { t: [0, -0.2 * crouch + 0.5 * air, 0] },
        spine_01: { r: [16 * crouch + 5 * air, 0, 0] },
        thigh_l: { r: [-55 * crouch - 30 * air, 0, 0] },
        calf_l: { r: [95 * crouch + 60 * air, 0, 0] },
        foot_l: { r: [-38 * crouch - 18 * air, 0, 0] },
        thigh_r: { r: [-55 * crouch - 18 * air, 0, 0] },
        calf_r: { r: [95 * crouch + 40 * air, 0, 0] },
        foot_r: { r: [-38 * crouch - 18 * air, 0, 0] },
        ...armsDown(-30 * crouch - 120 * air, -30 * crouch - 120 * air, 72 - 50 * air, 10),
      }
    },
  },
  {
    // Both hands on one weapon: wind up overhead, swing down in front, recover.
    name: 'Attack_Heavy_TwoHanded',
    duration: 1.4,
    pose: (p) => {
      const lift = p < 0.4 ? ease(-20, -165, p / 0.4) : p < 0.58 ? ease(-165, 35, (p - 0.4) / 0.18) : ease(35, -20, (p - 0.58) / 0.42)
      const bend = p < 0.4 ? ease(0, -12, p / 0.4) : p < 0.58 ? ease(-12, 28, (p - 0.4) / 0.18) : ease(28, 0, (p - 0.58) / 0.42)
      const drop = p < 0.4 ? 0 : p < 0.58 ? ease(0, 1, (p - 0.4) / 0.18) : ease(1, 0, (p - 0.58) / 0.42)
      return {
        pelvis: { t: [0, -0.1 * drop, 0] },
        spine_01: { r: [bend * 0.5, 0, 0] },
        spine_03: { r: [bend * 0.5, 0, 0] },
        upperarm_l: { r: [lift, -112, 0] },
        upperarm_r: { r: [lift, 112, 0] },
        lowerarm_l: { r: [0, -10, 0] },
        lowerarm_r: { r: [0, 10, 0] },
        thigh_l: { r: [-30 * drop, 0, 0] },
        calf_l: { r: [45 * drop, 0, 0] },
        foot_l: { r: [-15 * drop, 0, 0] },
        thigh_r: { r: [10 * drop, 0, 0] },
        calf_r: { r: [20 * drop, 0, 0] },
      }
    },
  },
  {
    name: 'Punch_Jab',
    duration: 0.7,
    pose: (p) => {
      const hit = Math.sin(Math.PI * Math.min(1, p / 0.6))
      return {
        spine_03: { r: [0, -15 * hit, 0] },
        upperarm_l: { r: [0, -80 * hit, -72 * (1 - hit)] },
        lowerarm_l: { r: [0, -60 * (1 - hit), 0] },
        upperarm_r: { r: [0, 0, 72] },
        lowerarm_r: { r: [0, 60, 0] },
      }
    },
  },
  {
    name: 'Wave',
    duration: 1.2,
    pose: (p) => ({
      ...armsDown(0, 0, 74, 8),
      upperarm_r: { r: [0, 0, -40] },
      lowerarm_r: { r: [0, 0, -80 + 25 * sin(p * 2)] },
    }),
  },
]

const libraryClipsFor = (names) =>
  LIBRARY_CLIPS.map((clip) => ({
    ...clip,
    pose: (p, t) => Object.fromEntries(Object.entries(clip.pose(p, t)).map(([slot, v]) => [names[slot] ?? slot, v])),
  }))

/** A small animation library on the engine's convention skeleton (with a plain body, so it can be looked at). */
export function buildMotionLibrary() {
  return humanoid({ name: 'MotionLibrary', names: CONVENTION, colors: { body: '#8a8f99', skin: '#c9ccd2', legs: '#5b616c', shoes: '#3a3e46' }, clips: libraryClipsFor(CONVENTION) }).glb()
}

/** A short, broad character on the convention names (no clips of its own). */
export function buildStocky() {
  return humanoid({ name: 'Stocky', names: CONVENTION, height: 1.35, hip: 0.55, shoulders: 0.26, hips: 0.12, armLength: 0.5, colors: { body: '#b4553b', skin: '#e9b48f', legs: '#4a3b6b', shoes: '#2b2230' } }).glb()
}

/** A tall, long-legged character with Mixamo bone names, arms in an A-pose (no clips of its own). */
export function buildLanky() {
  return humanoid({ name: 'Lanky', names: MIXAMO, root: false, height: 2.1, hip: 1.18, shoulders: 0.17, hips: 0.08, arms: 'A', armLength: 0.72, colors: { body: '#3f8f5a', skin: '#d9a77e', legs: '#2f3d55', shoes: '#22262e' } }).glb()
}

/** Every test model by file name. */
export function buildAll() {
  return { 'hero.glb': buildHero(), 'critter.glb': buildCritter(), 'windmill.glb': buildWindmill(), ...buildCrate(), 'motion-library.glb': buildMotionLibrary(), 'stocky.glb': buildStocky(), 'lanky.glb': buildLanky() }
}

// --- command line ----------------------------------------------------------------------------------

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const outFlag = process.argv.indexOf('--out')
  const out = outFlag > 0 ? resolve(process.argv[outFlag + 1]) : join(root, '.shots', 'models-fixtures')
  mkdirSync(out, { recursive: true })
  const files = buildAll()
  const meshopt = await buildHeroMeshopt()
  if (meshopt) files['hero-meshopt.glb'] = meshopt
  else console.warn('meshoptimizer is not installed: hero-meshopt.glb skipped')
  files['crate-ktx2.glb'] = await buildCrateKtx2()
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(out, name), data)
    console.log(`${join(out, name)}  ${typeof data === 'string' ? data.length : data.byteLength} bytes`)
  }
}
