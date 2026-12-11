#!/usr/bin/env node
/**
 * Procedural low-poly models for the "3D to pixel art" bake (tests, proof
 * screenshots), deterministic, no downloads. Unlike the plain test hero of
 * scripts/test-models.mjs these use separate MATERIALS per color (not
 * vertex colors) and carry the features that make pixel bakes hard: hair,
 * a long thin sword, a cape and a scarf that swing on their own bones,
 * chunky proportions.
 *
 *   node scripts/make-bake-models.mjs [--out <folder>]   (default .shots/bake-models)
 *
 *   ranger.glb   rigged adventurer, 1.7 m: Idle, Walk, Run, Jump, Attack
 *   cottage.glb  a small house with a pitched roof, chimney, door and windows (no skeleton)
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const FLOAT = 5126
const UNSIGNED_BYTE = 5121
const UNSIGNED_SHORT = 5123
const DEG = Math.PI / 180
const round = (v) => Math.round(v * 1e6) / 1e6

function quat(xd, yd, zd) {
  const x = (xd * DEG) / 2, y = (yd * DEG) / 2, z = (zd * DEG) / 2
  const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z)
  const s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z)
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}

/** Rotates [x, y, z] by XYZ Euler degrees (three.js order: R = Rx * Ry * Rz applied to v). */
function rotate(v, [xd, yd, zd]) {
  let [x, y, z] = v
  // Rz
  let c = Math.cos(zd * DEG), s = Math.sin(zd * DEG)
  ;[x, y] = [c * x - s * y, s * x + c * y]
  c = Math.cos(yd * DEG); s = Math.sin(yd * DEG)
  ;[x, z] = [c * x + s * z, -s * x + c * z]
  c = Math.cos(xd * DEG); s = Math.sin(xd * DEG)
  ;[y, z] = [c * y - s * z, s * y + c * z]
  return [x, y, z]
}

function linear(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
}

export class Gltf {
  constructor() {
    this.json = { asset: { version: '2.0', generator: 'Foliage bake models' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] }
    this.chunks = []
    this.length = 0
  }
  view(typed, target) {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (this.length % 4)) % 4
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad }
    const view = { buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength }
    if (target) view.target = target
    this.chunks.push(bytes.slice())
    this.length += bytes.byteLength
    this.json.bufferViews.push(view)
    return this.json.bufferViews.length - 1
  }
  accessor(typed, type, componentType, { target, minmax = false } = {}) {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    const accessor = { bufferView: this.view(typed, target), componentType, count: typed.length / size, type }
    if (minmax) {
      const min = new Array(size).fill(Infinity), max = new Array(size).fill(-Infinity)
      for (let i = 0; i < typed.length; i++) { const c = i % size; min[c] = Math.min(min[c], typed[i]); max[c] = Math.max(max[c], typed[i]) }
      accessor.min = min.map(round); accessor.max = max.map(round)
    }
    this.json.accessors.push(accessor)
    return this.json.accessors.length - 1
  }
  node(node) { this.json.nodes.push(node); return this.json.nodes.length - 1 }
  glb() {
    const bin = new Uint8Array(this.length)
    let o = 0
    for (const c of this.chunks) { bin.set(c, o); o += c.byteLength }
    this.json.buffers = [{ byteLength: bin.byteLength }]
    for (const key of Object.keys(this.json)) if (Array.isArray(this.json[key]) && this.json[key].length === 0) delete this.json[key]
    const json = new TextEncoder().encode(JSON.stringify(this.json))
    const jp = Math.ceil(json.byteLength / 4) * 4, bp = Math.ceil(bin.byteLength / 4) * 4
    const total = 12 + 8 + jp + 8 + bp
    const out = new Uint8Array(total)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true)
    dv.setUint32(12, jp, true); dv.setUint32(16, 0x4e4f534a, true)
    out.fill(0x20, 20, 20 + jp); out.set(json, 20)
    dv.setUint32(20 + jp, bp, true); dv.setUint32(24 + jp, 0x004e4942, true); out.set(bin, 28 + jp)
    return out
  }
}

const FACES = [
  [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
  [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
  [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
  [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
]

/** Geometry per material: boxes (optionally tapered and rotated), flat normals, one joint each. */
export class Shapes {
  constructor() { this.byMaterial = new Map() }
  group(material) {
    let g = this.byMaterial.get(material)
    if (!g) { g = { positions: [], normals: [], joints: [], indices: [] }; this.byMaterial.set(material, g) }
    return g
  }
  /** Box at `center` of `size`; `taper` scales the top face (x, z); `rot` Euler degrees around the center; `bevel` cuts the 4 vertical edges (octagonal prism). */
  box(material, center, size, joint = 0, { taper = 1, rot = [0, 0, 0], bevel = 0 } = {}) {
    const g = this.group(material)
    const [hx, hy, hz] = size.map((s) => s / 2)
    const corner = (sx, sy, sz) => {
      const t = sy > 0 ? taper : 1
      const p = rotate([sx * hx * t, sy * hy, sz * hz * t], rot)
      return [center[0] + p[0], center[1] + p[1], center[2] + p[2]]
    }
    const quad = (a, b, c, d) => {
      const base = g.positions.length / 3
      const n = normalOf(a, b, c)
      for (const v of [a, b, c, d]) { g.positions.push(...v); g.normals.push(...n); g.joints.push(joint, 0, 0, 0) }
      g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    if (bevel > 0) {
      // Octagonal prism: 8 sides, top and bottom octagons.
      const ring = (sy) => {
        const pts = []
        for (let k = 0; k < 8; k++) {
          const a = ((k + 0.5) * Math.PI) / 4
          const r = 1 / Math.cos(Math.PI / 8)
          pts.push([Math.cos(a) * r, sy, Math.sin(a) * r])
        }
        return pts.map(([x, y, z]) => corner(Math.max(-1, Math.min(1, x)) * (1 - bevel * 0) , y, Math.max(-1, Math.min(1, z))))
      }
      const lo = ring(-1), hi = ring(1)
      for (let k = 0; k < 8; k++) { const k2 = (k + 1) % 8; quad(lo[k2], lo[k], hi[k], hi[k2]) }
      const fan = (pts, up) => {
        const c = pts.reduce((s, p) => [s[0] + p[0] / 8, s[1] + p[1] / 8, s[2] + p[2] / 8], [0, 0, 0])
        for (let k = 0; k < 8; k++) { const k2 = (k + 1) % 8; up ? tri(c, pts[k2], pts[k]) : tri(c, pts[k], pts[k2]) }
      }
      const tri = (a, b, c) => {
        const base = g.positions.length / 3
        const n = normalOf(a, b, c)
        for (const v of [a, b, c]) { g.positions.push(...v); g.normals.push(...n); g.joints.push(joint, 0, 0, 0) }
        g.indices.push(base, base + 1, base + 2)
      }
      fan(hi, true); fan(lo, false)
      return
    }
    for (const [, corners] of FACES) {
      const [a, b, c, d] = corners.map(([sx, sy, sz]) => corner(sx, sy, sz))
      quad(a, b, c, d)
    }
  }
}

function normalOf(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(...n) || 1
  return n.map((x) => round(x / l))
}

export function materialOf(gltf, name, hex, extra = {}) {
  const c = linear(hex)
  gltf.json.materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...c.map(round), 1], metallicFactor: extra.metal ?? 0, roughnessFactor: extra.rough ?? 0.85 } })
  return gltf.json.materials.length - 1
}

export function primitives(gltf, shapes, skinned) {
  const out = []
  for (const [material, g] of shapes.byMaterial) {
    const attributes = {
      POSITION: gltf.accessor(new Float32Array(g.positions), 'VEC3', FLOAT, { target: 34962, minmax: true }),
      NORMAL: gltf.accessor(new Float32Array(g.normals), 'VEC3', FLOAT, { target: 34962 }),
    }
    if (skinned) {
      attributes.JOINTS_0 = gltf.accessor(new Uint8Array(g.joints), 'VEC4', UNSIGNED_BYTE, { target: 34962 })
      const w = new Float32Array(g.joints.length)
      for (let i = 0; i < w.length; i += 4) w[i] = 1
      attributes.WEIGHTS_0 = gltf.accessor(w, 'VEC4', FLOAT, { target: 34962 })
    }
    out.push({ attributes, indices: gltf.accessor(new Uint16Array(g.indices), 'SCALAR', UNSIGNED_SHORT, { target: 34963 }), material })
  }
  return out
}

// --- the ranger -----------------------------------------------------------------------------

const C = {
  skin: '#f0b48c', hair: '#d9832f', tunic: '#3f7f4a', tunicDark: '#2f5f3a', belt: '#7a4a2c', pants: '#5a4a6e',
  boots: '#5b3a2a', metal: '#c9d2dc', hilt: '#b8862e', cape: '#b8323a', scarf: '#f2c14e', eye: '#1c1622',
}

export const BONES = [
  { name: 'Root', parent: null, at: [0, 0, 0] },
  { name: 'Hips', parent: 'Root', at: [0, 0.78, 0] },
  { name: 'Spine', parent: 'Hips', at: [0, 0.12, 0] },
  { name: 'Chest', parent: 'Spine', at: [0, 0.2, 0] },
  { name: 'Head', parent: 'Chest', at: [0, 0.22, 0] },
  { name: 'UpperArm.L', parent: 'Chest', at: [0.22, 0.12, 0] },
  { name: 'LowerArm.L', parent: 'UpperArm.L', at: [0, -0.24, 0] },
  { name: 'Hand.L', parent: 'LowerArm.L', at: [0, -0.22, 0] },
  { name: 'UpperArm.R', parent: 'Chest', at: [-0.22, 0.12, 0] },
  { name: 'LowerArm.R', parent: 'UpperArm.R', at: [0, -0.24, 0] },
  { name: 'Hand.R', parent: 'LowerArm.R', at: [0, -0.22, 0] },
  { name: 'Sword', parent: 'Hand.R', at: [0, -0.04, 0.02] },
  { name: 'UpperLeg.L', parent: 'Hips', at: [0.1, -0.04, 0] },
  { name: 'LowerLeg.L', parent: 'UpperLeg.L', at: [0, -0.36, 0] },
  { name: 'Foot.L', parent: 'LowerLeg.L', at: [0, -0.34, 0] },
  { name: 'UpperLeg.R', parent: 'Hips', at: [-0.1, -0.04, 0] },
  { name: 'LowerLeg.R', parent: 'UpperLeg.R', at: [0, -0.36, 0] },
  { name: 'Foot.R', parent: 'LowerLeg.R', at: [0, -0.34, 0] },
  { name: 'Cape', parent: 'Chest', at: [0, 0.14, -0.15] },
  { name: 'CapeLow', parent: 'Cape', at: [0, -0.32, 0] },
  { name: 'Scarf', parent: 'Chest', at: [0.08, 0.16, -0.12] },
]

/** `bare`: without its sword, cape and scarf (their bones stay and move): a character to dress in gear. */
function rangerParts(add, w, bare = false) {
  const keep = add
  add = (mat, bone, ...rest) => (bare && ['Sword', 'Cape', 'CapeLow', 'Scarf'].includes(bone) ? undefined : keep(mat, bone, ...rest))
  const at = (bone, dx, dy, dz) => { const p = w(bone); return [p[0] + dx, p[1] + dy, p[2] + dz] }
  // Torso.
  add('pants', 'Hips', at('Hips', 0, -0.02, 0), [0.3, 0.16, 0.2])
  add('belt', 'Hips', at('Hips', 0, 0.07, 0), [0.32, 0.05, 0.22])
  add('metal', 'Hips', at('Hips', 0, 0.07, 0.115), [0.06, 0.05, 0.02])
  add('tunic', 'Spine', at('Spine', 0, 0.08, 0), [0.3, 0.2, 0.2], { taper: 1.08 })
  add('tunic', 'Chest', at('Chest', 0, 0.06, 0), [0.36, 0.2, 0.22], { taper: 0.9 })
  add('tunicDark', 'Chest', at('Chest', 0.0, 0.04, 0.112), [0.08, 0.16, 0.02])
  // Scarf: a collar ring and a tail on its own bone.
  add('scarf', 'Chest', at('Chest', 0, 0.18, 0), [0.26, 0.07, 0.22])
  add('scarf', 'Scarf', at('Scarf', 0, -0.12, -0.02), [0.08, 0.26, 0.04])
  // Head: big (chunky), hair on top and back, a fringe, eyes on the front.
  add('skin', 'Head', at('Head', 0, 0.04, 0), [0.1, 0.08, 0.1])
  add('skin', 'Head', at('Head', 0, 0.2, 0.01), [0.32, 0.3, 0.3], { bevel: 1 })
  add('hair', 'Head', at('Head', 0, 0.36, -0.02), [0.35, 0.1, 0.33], { taper: 0.85 })
  add('hair', 'Head', at('Head', 0, 0.24, -0.14), [0.35, 0.28, 0.08])
  add('hair', 'Head', at('Head', 0.08, 0.31, 0.15), [0.18, 0.07, 0.04], { rot: [0, 0, -12] })
  add('hair', 'Head', at('Head', 0.15, 0.26, -0.07), [0.05, 0.14, 0.14])
  add('hair', 'Head', at('Head', -0.15, 0.26, -0.07), [0.05, 0.14, 0.14])
  add('hair', 'Head', at('Head', 0.02, 0.43, -0.06), [0.08, 0.08, 0.1], { rot: [20, 0, 15] })
  add('eye', 'Head', at('Head', 0.065, 0.2, 0.16), [0.045, 0.07, 0.02])
  add('eye', 'Head', at('Head', -0.065, 0.2, 0.16), [0.045, 0.07, 0.02])
  // Cape in two swinging pieces.
  add('cape', 'Cape', at('Cape', 0, -0.15, -0.02), [0.36, 0.32, 0.03], { taper: 0.85 })
  add('cape', 'CapeLow', at('CapeLow', 0, -0.14, -0.02), [0.4, 0.3, 0.03], { taper: 0.92 })
  for (const s of ['L', 'R']) {
    const x = s === 'L' ? 1 : -1
    add('tunic', `UpperArm.${s}`, at(`UpperArm.${s}`, 0.01 * x, -0.1, 0), [0.11, 0.24, 0.11])
    add('skin', `LowerArm.${s}`, at(`LowerArm.${s}`, 0, -0.1, 0), [0.09, 0.22, 0.09])
    add('belt', `LowerArm.${s}`, at(`LowerArm.${s}`, 0, -0.17, 0), [0.1, 0.07, 0.1])
    add('skin', `Hand.${s}`, at(`Hand.${s}`, 0, -0.04, 0), [0.1, 0.1, 0.1])
    add('pants', `UpperLeg.${s}`, at(`UpperLeg.${s}`, 0, -0.17, 0), [0.13, 0.36, 0.14])
    add('pants', `LowerLeg.${s}`, at(`LowerLeg.${s}`, 0, -0.12, 0), [0.11, 0.26, 0.12])
    add('boots', `LowerLeg.${s}`, at(`LowerLeg.${s}`, 0, -0.27, 0), [0.13, 0.14, 0.14])
    add('boots', `Foot.${s}`, at(`Foot.${s}`, 0, -0.025, 0.04), [0.13, 0.07, 0.24])
  }
  // Sword in the right hand: grip, crossguard, long thin blade (pointing forward-down at rest).
  add('hilt', 'Sword', at('Sword', 0, 0, 0), [0.04, 0.12, 0.04])
  add('hilt', 'Sword', at('Sword', 0, -0.07, 0), [0.16, 0.03, 0.05])
  add('metal', 'Sword', at('Sword', 0, -0.4, 0), [0.05, 0.62, 0.016])
}

const sin = (p) => Math.sin(p * Math.PI * 2)
const cos = (p) => Math.cos(p * Math.PI * 2)

function gait(p, swing, knee, arm, elbow) {
  const s = sin(p)
  return {
    'UpperLeg.L': { r: [-swing * s, 0, 0] },
    'LowerLeg.L': { r: [knee * Math.max(0, sin(p + 0.25)), 0, 0] },
    'Foot.L': { r: [swing * 0.3 * s, 0, 0] },
    'UpperLeg.R': { r: [swing * s, 0, 0] },
    'LowerLeg.R': { r: [knee * Math.max(0, sin(p + 0.75)), 0, 0] },
    'Foot.R': { r: [-swing * 0.3 * s, 0, 0] },
    'UpperArm.L': { r: [arm * s, 0, 6] },
    'LowerArm.L': { r: [-elbow, 0, 0] },
    'UpperArm.R': { r: [-arm * s * 0.6, 0, -6] },
    'LowerArm.R': { r: [-elbow - 20, 0, 0] },
  }
}

const RANGER_CLIPS = [
  {
    name: 'Idle', duration: 2.4,
    pose: (p) => ({
      Hips: { t: [0, -0.01 * (1 - cos(p)) * 0.5, 0] },
      Chest: { r: [2 * sin(p), 0, 0] },
      Head: { r: [-1.5 * sin(p), 0, 0] },
      'UpperArm.L': { r: [4, 0, 8 + 2 * sin(p)] },
      'LowerArm.L': { r: [-14, 0, 0] },
      'UpperArm.R': { r: [10, 0, -10 - 2 * sin(p)] },
      'LowerArm.R': { r: [-40, 0, 0] },
      Sword: { r: [-30, 0, 0] },
      Cape: { r: [6 + 3 * sin(p + 0.2), 0, 0] },
      CapeLow: { r: [4 + 4 * sin(p + 0.35), 0, 0] },
      Scarf: { r: [10 + 5 * sin(p + 0.3), 0, 6] },
    }),
  },
  {
    name: 'Walk', duration: 1,
    pose: (p) => ({
      Root: { t: [0, 0, 1.3 * p] },
      Hips: { t: [0, -0.025 + 0.025 * Math.abs(cos(p)), 0], r: [0, 7 * sin(p), 0] },
      Chest: { r: [4, -9 * sin(p), 0] },
      Head: { r: [-3, 5 * sin(p), 0] },
      ...gait(p, 30, 50, 28, 14),
      Sword: { r: [-30, 0, 0] },
      Cape: { r: [16 + 6 * Math.abs(sin(p)), 0, 2 * sin(p)] },
      CapeLow: { r: [10 + 8 * Math.abs(sin(p + 0.1)), 0, 0] },
      Scarf: { r: [30 + 8 * sin(p * 2), 0, 8] },
    }),
  },
  {
    name: 'Run', duration: 0.64,
    pose: (p) => ({
      Root: { t: [0, 0, 2.6 * p] },
      Hips: { t: [0, -0.07 + 0.07 * Math.abs(cos(p)), 0], r: [0, 10 * sin(p), 0] },
      Spine: { r: [14, 0, 0] },
      Chest: { r: [4, -12 * sin(p), 0] },
      Head: { r: [-14, 5 * sin(p), 0] },
      ...gait(p, 55, 100, 50, 75),
      Sword: { r: [-50, 0, 0] },
      Cape: { r: [30 + 6 * sin(p * 2), 0, 3 * sin(p)] },
      CapeLow: { r: [16 + 8 * sin(p * 2 + 0.3), 0, 0] },
      Scarf: { r: [55 + 10 * sin(p * 2), 0, 10] },
    }),
  },
  {
    name: 'Jump', duration: 0.9,
    pose: (p) => {
      const crouch = p < 0.25 ? sin(p) : p > 0.75 ? sin((p - 0.75) * 2) * 0.8 : 0
      const air = p >= 0.25 && p <= 0.75 ? Math.sin(((p - 0.25) / 0.5) * Math.PI) : 0
      return {
        Hips: { t: [0, -0.18 * crouch + 0.5 * air, 0] },
        Spine: { r: [16 * crouch + 4 * air, 0, 0] },
        Head: { r: [-10 * crouch, 0, 0] },
        'UpperLeg.L': { r: [-55 * crouch - 40 * air, 0, 0] },
        'LowerLeg.L': { r: [95 * crouch + 80 * air, 0, 0] },
        'UpperLeg.R': { r: [-55 * crouch - 15 * air, 0, 0] },
        'LowerLeg.R': { r: [95 * crouch + 40 * air, 0, 0] },
        'UpperArm.L': { r: [-20 * crouch - 120 * air, 0, 14] },
        'UpperArm.R': { r: [10 * crouch + 30 * air, 0, -30 * air - 8] },
        'LowerArm.L': { r: [-20 * air, 0, 0] },
        'LowerArm.R': { r: [-40, 0, 0] },
        Sword: { r: [-30 - 30 * air, 0, 0] },
        Cape: { r: [10 + 50 * air - 20 * crouch, 0, 0] },
        CapeLow: { r: [8 + 30 * air, 0, 0] },
        Scarf: { r: [20 + 60 * air, 0, 8] },
      }
    },
  },
  {
    name: 'Attack', duration: 0.8,
    pose: (p) => {
      // Wind-up (0-0.35), slash (0.35-0.5), follow-through and recover.
      const wind = p < 0.35 ? Math.sin((p / 0.35) * Math.PI / 2) : p < 0.5 ? 1 - (p - 0.35) / 0.15 : 0
      const slash = p < 0.35 ? 0 : p < 0.5 ? (p - 0.35) / 0.15 : Math.max(0, 1 - (p - 0.5) / 0.5)
      return {
        Hips: { t: [0, -0.04 * slash, 0], r: [0, -25 * wind + 30 * slash, 0] },
        Spine: { r: [6 * slash, 0, 0] },
        Chest: { r: [-8 * wind + 10 * slash, -20 * wind + 25 * slash, 0] },
        'UpperArm.R': { r: [-150 * wind + 60 * slash, 0, -20 - 20 * wind] },
        'LowerArm.R': { r: [-60 * wind - 10 * slash, 0, 0] },
        Sword: { r: [-30 + 30 * slash, 0, 0] },
        'UpperArm.L': { r: [-20 * slash, 0, 20 + 20 * wind] },
        'LowerArm.L': { r: [-40, 0, 0] },
        'UpperLeg.L': { r: [-20 * slash, 0, 0] },
        'LowerLeg.L': { r: [20 * slash, 0, 0] },
        'UpperLeg.R': { r: [15 * slash, 0, 0] },
        Cape: { r: [8 + 25 * slash, 0, 10 * slash] },
        CapeLow: { r: [6 + 15 * slash, 0, 0] },
        Scarf: { r: [15 + 30 * slash, 0, 8] },
      }
    },
  },
]

function animation(gltf, clip, bones, nodeOf) {
  const FPS = 30
  const steps = Math.max(1, Math.round(clip.duration * FPS))
  const times = new Float32Array(steps + 1)
  for (let i = 0; i <= steps; i++) times[i] = round((clip.duration * i) / steps)
  const poses = [...times].map((t) => clip.pose(t / clip.duration, t))
  const input = gltf.accessor(times, 'SCALAR', FLOAT, { minmax: true })
  const samplers = [], channels = []
  bones.forEach((bone, i) => {
    if (poses.some((p) => p[bone.name]?.r)) {
      const out = new Float32Array(times.length * 4)
      poses.forEach((p, k) => out.set(quat(...(p[bone.name]?.r ?? [0, 0, 0])).map(round), k * 4))
      samplers.push({ input, output: gltf.accessor(out, 'VEC4', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'rotation' } })
    }
    if (poses.some((p) => p[bone.name]?.t)) {
      const out = new Float32Array(times.length * 3)
      poses.forEach((p, k) => { const t = p[bone.name]?.t ?? [0, 0, 0]; out.set([bone.at[0] + t[0], bone.at[1] + t[1], bone.at[2] + t[2]].map(round), k * 3) })
      samplers.push({ input, output: gltf.accessor(out, 'VEC3', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'translation' } })
    }
  })
  return { name: clip.name, samplers, channels }
}

const EXTRA_CLIPS = [
  { name: 'Crouch', duration: 1.6, pose: (p) => ({ Hips: { t: [0, -0.22, 0] }, Spine: { r: [18 + 2 * sin(p), 0, 0] }, Head: { r: [-14, 0, 0] }, 'UpperLeg.L': { r: [-70, 0, 0] }, 'LowerLeg.L': { r: [110, 0, 0] }, 'Foot.L': { r: [-40, 0, 0] }, 'UpperLeg.R': { r: [-40, 0, 0] }, 'LowerLeg.R': { r: [100, 0, 0] }, 'Foot.R': { r: [-55, 0, 0] }, 'UpperArm.R': { r: [-30, 0, -15] }, 'LowerArm.R': { r: [-60, 0, 0] }, Cape: { r: [20, 0, 0] } }) },
  { name: 'Cast', duration: 1.1, pose: (p) => { const up = Math.sin(Math.min(1, p * 1.6) * Math.PI / 2); return { Chest: { r: [-8 * up, 0, 0] }, Head: { r: [-10 * up, 0, 0] }, 'UpperArm.L': { r: [-160 * up, 0, 10] }, 'LowerArm.L': { r: [-10, 0, 0] }, 'UpperArm.R': { r: [10, 0, -20] }, 'LowerArm.R': { r: [-40, 0, 0] }, Cape: { r: [10 + 20 * up, 0, 0] }, Scarf: { r: [20 + 30 * up, 0, 8] } } } },
  { name: 'Hurt', duration: 0.5, pose: (p) => { const k = Math.sin(p * Math.PI); return { Hips: { t: [0, 0, -0.08 * k] }, Spine: { r: [-20 * k, 0, 0] }, Head: { r: [-25 * k, 0, 10 * k] }, 'UpperArm.L': { r: [-40 * k, 0, 30 * k] }, 'UpperArm.R': { r: [-40 * k, 0, -30 * k] }, Cape: { r: [30 * k, 0, 0] } } } },
  { name: 'Die', duration: 1.2, pose: (p) => { const k = Math.min(1, p * 1.4); return { Hips: { t: [0, -0.62 * k, -0.2 * k], r: [-80 * k, 0, 0] }, Head: { r: [-30 * k, 0, 0] }, 'UpperLeg.L': { r: [70 * k, 0, 0] }, 'UpperLeg.R': { r: [60 * k, 0, 0] }, 'UpperArm.L': { r: [-90 * k, 0, 40 * k] }, 'UpperArm.R': { r: [-90 * k, 0, -40 * k] }, Cape: { r: [-30 * k, 0, 0] } } } },
  { name: 'Dash', duration: 0.5, pose: (p) => ({ Root: { t: [0, 0, 3 * p] }, Hips: { t: [0, -0.12, 0] }, Spine: { r: [30, 0, 0] }, Head: { r: [-25, 0, 0] }, 'UpperLeg.L': { r: [-60, 0, 0] }, 'LowerLeg.L': { r: [40, 0, 0] }, 'UpperLeg.R': { r: [40, 0, 0] }, 'LowerLeg.R': { r: [70, 0, 0] }, 'UpperArm.L': { r: [50, 0, 10] }, 'UpperArm.R': { r: [60, 0, -10] }, Cape: { r: [70, 0, 0] }, CapeLow: { r: [20, 0, 0] }, Scarf: { r: [80, 0, 10] } }) },
  { name: 'Block', duration: 1, pose: (p) => ({ Hips: { t: [0, -0.06, 0] }, Spine: { r: [6, 0, 0] }, 'UpperArm.R': { r: [-90, 0, -50] }, 'LowerArm.R': { r: [-70, 0, 0] }, Sword: { r: [0, 0, 70] }, 'UpperArm.L': { r: [-60, 0, 30] }, 'LowerArm.L': { r: [-80, 0, 0] }, 'UpperLeg.L': { r: [-15, 0, 0] }, 'LowerLeg.L': { r: [20, 0, 0] }, Cape: { r: [10 + 3 * sin(p), 0, 0] } }) },
  { name: 'Wave', duration: 1.2, pose: (p) => ({ Chest: { r: [0, 6, 2] }, Head: { r: [0, 8, -4] }, 'UpperArm.L': { r: [0, 0, 150] }, 'LowerArm.L': { r: [0, 0, 25 - 30 * sin(p * 2)] }, 'UpperArm.R': { r: [10, 0, -10] }, 'LowerArm.R': { r: [-40, 0, 0] }, Cape: { r: [8, 0, 0] } }) },
]

export function buildRanger({ bare = false } = {}) {
  const gltf = new Gltf()
  const index = new Map(BONES.map((b, i) => [b.name, i]))
  const world = []
  BONES.forEach((b, i) => {
    const parent = b.parent ? world[index.get(b.parent)] : [0, 0, 0]
    world[i] = [parent[0] + b.at[0], parent[1] + b.at[1], parent[2] + b.at[2]]
  })
  const nodeOf = BONES.map((b) => gltf.node({ name: b.name, translation: b.at.map(round) }))
  BONES.forEach((b, i) => {
    const children = BONES.map((c, j) => (c.parent === b.name ? nodeOf[j] : -1)).filter((j) => j >= 0)
    if (children.length) gltf.json.nodes[nodeOf[i]].children = children
  })
  const materials = Object.fromEntries(Object.entries(C).map(([name, hex]) => [name, materialOf(gltf, name[0].toUpperCase() + name.slice(1), hex, name === 'metal' ? { metal: 0.6, rough: 0.35 } : {})]))
  const shapes = new Shapes()
  rangerParts((mat, bone, center, size, opts) => shapes.box(materials[mat], center, size, index.get(bone), opts), (b) => world[index.get(b)], bare)
  gltf.json.meshes.push({ name: 'RangerBody', primitives: primitives(gltf, shapes, true) })
  const ibm = new Float32Array(BONES.length * 16)
  BONES.forEach((_, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -world[i][0], -world[i][1], -world[i][2], 1], i * 16))
  gltf.json.skins = [{ name: 'RangerSkeleton', inverseBindMatrices: gltf.accessor(ibm, 'MAT4', FLOAT), joints: nodeOf, skeleton: nodeOf[0] }]
  const meshNode = gltf.node({ name: 'Ranger', mesh: 0, skin: 0 })
  gltf.json.scenes[0].nodes = [nodeOf[0], meshNode]
  gltf.json.animations = [...RANGER_CLIPS, ...EXTRA_CLIPS].map((clip) => animation(gltf, clip, BONES, nodeOf))
  return gltf.glb()
}

// --- the cottage ---------------------------------------------------------------------------

export function buildCottage() {
  const gltf = new Gltf()
  const m = {
    wall: materialOf(gltf, 'Wall', '#e8d8b8'),
    timber: materialOf(gltf, 'Timber', '#7a4e32'),
    roof: materialOf(gltf, 'Roof', '#c4543c'),
    stone: materialOf(gltf, 'Stone', '#8d8f9e'),
    door: materialOf(gltf, 'Door', '#5c3a26'),
    glass: materialOf(gltf, 'Glass', '#7fc4e0'),
    grass: materialOf(gltf, 'Grass', '#6fae4f'),
  }
  const s = new Shapes()
  // Base plinth and walls (3 x 2.4 footprint).
  s.box(m.grass, [0, 0.05, 0], [4, 0.1, 4])
  s.box(m.stone, [0, 0.25, 0], [3.0, 0.3, 2.4])
  s.box(m.wall, [0, 1.25, 0], [2.9, 1.7, 2.3])
  // Timber frame: corners and a beam.
  for (const [x, z] of [[-1.45, -1.15], [1.45, -1.15], [-1.45, 1.15], [1.45, 1.15]]) s.box(m.timber, [x, 1.25, z], [0.14, 1.7, 0.14])
  s.box(m.timber, [0, 2.1, 1.16], [2.95, 0.14, 0.1])
  s.box(m.timber, [1.46, 2.1, 0], [0.1, 0.14, 2.35])
  // Roof: two slabs meeting at a ridge along X, gable walls.
  const pitch = 34
  const run = 1.42
  const rise = Math.tan(pitch * DEG) * run
  const slab = run / Math.cos(pitch * DEG) + 0.25
  s.box(m.roof, [0, 2.2 + rise / 2, 0.66], [3.4, 0.14, slab], { rot: [pitch, 0, 0] })
  s.box(m.roof, [0, 2.2 + rise / 2, -0.66], [3.4, 0.14, slab], { rot: [-pitch, 0, 0] })
  s.box(m.wall, [1.38, 2.1 + rise / 2 - 0.05, 0], [0.12, rise, 2.0], { taper: 0.05 })
  s.box(m.wall, [-1.38, 2.1 + rise / 2 - 0.05, 0], [0.12, rise, 2.0], { taper: 0.05 })
  s.box(m.timber, [0, 2.2 + rise + 0.06, 0], [3.5, 0.12, 0.16])
  // Chimney.
  s.box(m.stone, [-0.85, 2.7 + rise / 2, -0.5], [0.4, 1.3, 0.4])
  s.box(m.stone, [-0.85, 3.35 + rise / 2, -0.5], [0.5, 0.12, 0.5])
  // Door (front, +Z) with a step, windows.
  s.box(m.door, [0.55, 0.95, 1.17], [0.62, 1.1, 0.06])
  s.box(m.stone, [0.55, 0.12, 1.4], [0.8, 0.12, 0.4])
  s.box(m.glass, [-0.7, 1.35, 1.17], [0.55, 0.5, 0.05])
  s.box(m.timber, [-0.7, 1.35, 1.19], [0.06, 0.55, 0.04])
  s.box(m.timber, [-0.7, 1.08, 1.2], [0.7, 0.07, 0.08])
  s.box(m.glass, [1.47, 1.35, -0.3], [0.05, 0.5, 0.55])
  s.box(m.timber, [1.49, 1.35, -0.3], [0.04, 0.55, 0.06])
  gltf.json.meshes.push({ name: 'Cottage', primitives: primitives(gltf, s, false) })
  gltf.json.scenes[0].nodes = [gltf.node({ name: 'Cottage', mesh: 0 })]
  return gltf.glb()
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const i = process.argv.indexOf('--out')
  const out = resolve(i > 0 ? process.argv[i + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', '.shots', 'bake-models'))
  mkdirSync(out, { recursive: true })
  for (const [name, bytes] of Object.entries({ 'ranger.glb': buildRanger(), 'cottage.glb': buildCottage() })) {
    writeFileSync(join(out, name), bytes)
    console.log(join(out, name), bytes.byteLength, 'bytes')
  }
}
