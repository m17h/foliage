/**
 * The built-in hero's body: smooth, low-poly parts (tubes along limbs and
 * the torso, ellipsoids for head, hands and feet) with skin weights blended
 * across joints, so elbows, knees and the waist bend without gaps; a face
 * (eyes with a highlight, brows, nose, mouth, ears), hair, a tunic with a
 * belt, trousers, boots, bracers, a cloak on its own bones and a sword.
 */
import { boneHead, boneIndex, type Vec3 } from './skeleton'

export interface HeroColors {
  skin: string
  hair: string
  cloth: string
  pants: string
  boots: string
  leather: string
  cloak: string
  metal: string
  trim: string
}

export interface HeroLook {
  colors: HeroColors
  cloak: boolean
  sword: boolean
  hair: 'short' | 'long' | 'none'
}

export type Weights = [number, number][]

/** One material's geometry. */
export class Part {
  positions: number[] = []
  normals: number[] = []
  joints: number[] = []
  weights: number[] = []
  indices: number[] = []
  get count(): number {
    return this.positions.length / 3
  }
}

export interface MaterialSpec {
  name: string
  color: string
  roughness: number
  metalness: number
  doubleSided?: boolean
  emissive?: string
}

/** Geometry grouped by material. */
export class BodyBuilder {
  readonly parts = new Map<string, Part>()
  readonly materials = new Map<string, MaterialSpec>()

  material(spec: MaterialSpec): string {
    if (!this.materials.has(spec.name)) this.materials.set(spec.name, spec)
    return spec.name
  }

  private part(material: string): Part {
    let p = this.parts.get(material)
    if (!p) this.parts.set(material, (p = new Part()))
    return p
  }

  /**
   * Adds a surface: vertices with weights, quads/triangles as index lists; smooth normals. With
   * `inside` (a point inside the shape per vertex), every triangle is turned to face outward.
   */
  add(material: string, verts: Vec3[], weights: Weights[], faces: number[][], inside?: Vec3[]): void {
    const p = this.part(material)
    const base = p.count
    const normals: Vec3[] = verts.map(() => [0, 0, 0])
    const tris: [number, number, number][] = []
    for (const f of faces) for (let i = 1; i + 1 < f.length; i++) tris.push([f[0]!, f[i]!, f[i + 1]!])
    if (inside) {
      for (const t of tris) {
        const [a, b2, c2] = t
        const A = verts[a]!, B = verts[b2]!, C = verts[c2]!
        const u: Vec3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
        const v: Vec3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]
        const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        const mid: Vec3 = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3]
        const inn = [inside[a]!, inside[b2]!, inside[c2]!].reduce((s2, q) => [s2[0] + q[0] / 3, s2[1] + q[1] / 3, s2[2] + q[2] / 3] as Vec3, [0, 0, 0] as Vec3)
        if (n[0] * (mid[0] - inn[0]) + n[1] * (mid[1] - inn[1]) + n[2] * (mid[2] - inn[2]) < 0) { t[1] = c2; t[2] = b2 }
      }
    }
    for (const [a, b, c] of tris) {
      const A = verts[a]!, B = verts[b]!, C = verts[c]!
      const u: Vec3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
      const v: Vec3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]
      const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      for (const k of [a, b, c]) for (let j = 0; j < 3; j++) normals[k]![j]! += n[j]!
    }
    verts.forEach((v, i) => {
      const n = normals[i]!
      const len = Math.hypot(n[0], n[1], n[2]) || 1
      p.positions.push(v[0], v[1], v[2])
      p.normals.push(n[0] / len, n[1] / len, n[2] / len)
      const w = [...weights[i]!].sort((x, y) => y[1] - x[1]).slice(0, 4)
      const total = w.reduce((s, [, x]) => s + x, 0) || 1
      for (let k = 0; k < 4; k++) {
        p.joints.push(w[k]?.[0] ?? 0)
        p.weights.push(w[k] ? w[k]![1] / total : 0)
      }
    })
    for (const [a, b, c] of tris) p.indices.push(base + a, base + b, base + c)
  }
}

// --- shapes -------------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

export interface Ring {
  /** Center of the ring. */
  at: Vec3
  /** Radius across (the first axis perpendicular to the tube) and the second one. */
  r: [number, number]
  w: Weights
}

/**
 * A tube through rings (each perpendicular to the tube's direction), smooth,
 * capped at the ends unless `open`. `segments` around.
 */
export function tube(b: BodyBuilder, material: string, rings: Ring[], segments = 12, options: { open?: boolean; capStart?: boolean; capEnd?: boolean } = {}): void {
  const verts: Vec3[] = []
  const weights: Weights[] = []
  const faces: number[][] = []
  const inside: Vec3[] = []
  const dir = norm(sub(rings[rings.length - 1]!.at, rings[0]!.at))
  const ref: Vec3 = Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]
  const u = norm(cross(ref, dir))
  const v = norm(cross(dir, u))
  for (const ring of rings) {
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2
      const ca = Math.cos(a) * ring.r[0]
      const sa = Math.sin(a) * ring.r[1]
      verts.push([ring.at[0] + u[0] * ca + v[0] * sa, ring.at[1] + u[1] * ca + v[1] * sa, ring.at[2] + u[2] * ca + v[2] * sa])
      weights.push(ring.w)
      inside.push(ring.at)
    }
  }
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s
      const b2 = r * segments + ((s + 1) % segments)
      faces.push([a, b2, b2 + segments, a + segments])
    }
  }
  const capStart = options.capStart ?? !options.open
  const capEnd = options.capEnd ?? !options.open
  if (capStart) {
    const c = verts.length
    verts.push(rings[0]!.at)
    weights.push(rings[0]!.w)
    inside.push(rings.length > 1 ? rings[1]!.at : rings[0]!.at)
    for (let s = 0; s < segments; s++) faces.push([c, (s + 1) % segments, s])
  }
  if (capEnd) {
    const c = verts.length
    const last = rings.length - 1
    verts.push(rings[last]!.at)
    weights.push(rings[last]!.w)
    inside.push(rings[Math.max(0, last - 1)]!.at)
    for (let s = 0; s < segments; s++) faces.push([c, last * segments + s, last * segments + ((s + 1) % segments)])
  }
  b.add(material, verts, weights, faces, inside)
}

/** An ellipsoid (smooth). `keep(centerOfFace)` drops faces (hair caps). */
export function ellipsoid(b: BodyBuilder, material: string, center: Vec3, radii: Vec3, w: Weights | ((p: Vec3) => Weights), options: { segments?: number; rings?: number; keep?: (p: Vec3) => boolean; tiltX?: number; tiltZ?: number } = {}): void {
  const segments = options.segments ?? 14
  const rings = options.rings ?? 10
  const verts: Vec3[] = []
  const faces: number[][] = []
  const tx = ((options.tiltX ?? 0) * Math.PI) / 180
  const tz = ((options.tiltZ ?? 0) * Math.PI) / 180
  const place = (x: number, y: number, z: number): Vec3 => {
    // Tilt about X, then about Z, around the center.
    let y1 = y * Math.cos(tx) - z * Math.sin(tx)
    const z1 = y * Math.sin(tx) + z * Math.cos(tx)
    const x2 = x * Math.cos(tz) - y1 * Math.sin(tz)
    y1 = x * Math.sin(tz) + y1 * Math.cos(tz)
    return [center[0] + x2, center[1] + y1, center[2] + z1]
  }
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * Math.PI
    for (let s = 0; s < segments; s++) {
      const th = (s / segments) * Math.PI * 2
      verts.push(place(radii[0] * Math.sin(phi) * Math.cos(th), radii[1] * Math.cos(phi), radii[2] * Math.sin(phi) * Math.sin(th)))
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s
      const c = r * segments + ((s + 1) % segments)
      const face = [a, c, c + segments, a + segments]
      if (options.keep) {
        const m = face.map((i) => verts[i]!).reduce((acc, p) => [acc[0] + p[0] / 4, acc[1] + p[1] / 4, acc[2] + p[2] / 4] as Vec3, [0, 0, 0] as Vec3)
        if (!options.keep(m)) continue
      }
      faces.push(face)
    }
  }
  const weights = verts.map((p) => (typeof w === 'function' ? w(p) : w))
  b.add(material, verts, weights, faces, verts.map(() => center))
}

// --- weights --------------------------------------------------------------------------------

const W = (name: string, w = 1): [number, number] => [boneIndex(name), w]

/** Blends between bones placed along a coordinate (`at` values ascending). */
/** Weights along a line: `stops` in increasing order of value, each a bone and where it takes over. */
function blend(value: number, stops: [string, number][]): Weights {
  if (value <= stops[0]![1]) return [W(stops[0]![0])]
  for (let i = 0; i + 1 < stops.length; i++) {
    const [a, va] = stops[i]!
    const [b, vb] = stops[i + 1]!
    if (value <= vb) {
      const t = (value - va) / (vb - va)
      const s = t * t * (3 - 2 * t)
      return [W(a, 1 - s), W(b, s)]
    }
  }
  return [W(stops[stops.length - 1]![0])]
}

// --- the body ---------------------------------------------------------------------------------

export function buildBody(b: BodyBuilder, look: HeroLook): void {
  const c = look.colors
  const skin = b.material({ name: 'Skin', color: c.skin, roughness: 0.62, metalness: 0 })
  const lips = b.material({ name: 'Lips', color: '#9c5444', roughness: 0.6, metalness: 0 })
  const eye = b.material({ name: 'Eyes', color: '#211c26', roughness: 0.25, metalness: 0 })
  const shine = b.material({ name: 'Eye shine', color: '#ffffff', roughness: 0.2, metalness: 0, emissive: '#666666' })
  const hair = b.material({ name: 'Hair', color: c.hair, roughness: 0.78, metalness: 0 })
  const cloth = b.material({ name: 'Tunic', color: c.cloth, roughness: 0.86, metalness: 0, doubleSided: true })
  const pants = b.material({ name: 'Trousers', color: c.pants, roughness: 0.9, metalness: 0 })
  const boots = b.material({ name: 'Boots', color: c.boots, roughness: 0.7, metalness: 0 })
  const leather = b.material({ name: 'Leather', color: c.leather, roughness: 0.68, metalness: 0 })
  const trim = b.material({ name: 'Trim', color: c.trim, roughness: 0.35, metalness: 0.75 })

  // Torso: hips to shoulders, weighted up the spine.
  const spine: [string, number][] = [['pelvis', 0.95], ['spine_01', 1.06], ['spine_02', 1.18], ['spine_03', 1.32]]
  const torso: [number, number, number, number][] = [
    // y, half width, half depth, z center
    [0.84, 0.13, 0.1, -0.015], [0.9, 0.165, 0.115, -0.015], [0.99, 0.162, 0.112, -0.012], [1.08, 0.15, 0.106, -0.008],
    [1.2, 0.168, 0.115, -0.005], [1.3, 0.188, 0.126, -0.004], [1.38, 0.196, 0.12, -0.006], [1.44, 0.17, 0.1, -0.008], [1.49, 0.085, 0.07, -0.006],
  ]
  tube(b, cloth, torso.map(([y, rx, rz, z]) => ({ at: [0, y, z], r: [rx, rz], w: blend(y, spine) })), 16)
  // Tunic skirt over the hips, following the legs a little.
  const skirt = (y: number, rx: number, rz: number): Ring => ({ at: [0, y, -0.01], r: [rx, rz], w: blend(y, [['pelvis', 0.8], ['pelvis', 0.95]]) })
  const skirtRings = [skirt(0.97, 0.163, 0.113), skirt(0.9, 0.184, 0.13), skirt(0.78, 0.212, 0.15)]
  tubeWithSideWeights(b, cloth, skirtRings)
  // Belt and buckle.
  tube(b, leather, [{ at: [0, 0.975, -0.012], r: [0.17, 0.12], w: blend(0.975, spine) }, { at: [0, 1.02, -0.012], r: [0.166, 0.117], w: blend(1.02, spine) }], 16, { open: true })
  ellipsoid(b, trim, [0, 0.997, 0.11], [0.03, 0.026, 0.012], [W('pelvis', 0.5), W('spine_01', 0.5)], { segments: 8, rings: 6 })
  // Neck and head.
  tube(b, skin, [{ at: [0, 1.46, -0.01], r: [0.055, 0.052], w: [W('spine_03')] }, { at: [0, 1.55, 0.0], r: [0.052, 0.05], w: [W('neck_01')] }, { at: [0, 1.62, 0.01], r: [0.05, 0.048], w: [W('Head')] }], 10)
  const head = W('Head')
  ellipsoid(b, skin, [0, 1.685, 0.015], [0.118, 0.135, 0.126], [head], { segments: 18, rings: 14 })
  ellipsoid(b, skin, [0, 1.625, 0.035], [0.088, 0.062, 0.09], [head], { segments: 14, rings: 8 })
  for (const s of [1, -1]) {
    ellipsoid(b, skin, [0.117 * s, 1.672, 0.0], [0.02, 0.034, 0.028], [head], { segments: 8, rings: 6 })
    ellipsoid(b, eye, [0.044 * s, 1.69, 0.128], [0.019, 0.026, 0.011], [head], { segments: 10, rings: 7 })
    ellipsoid(b, shine, [0.044 * s + 0.007, 1.699, 0.137], [0.006, 0.007, 0.004], [head], { segments: 6, rings: 4 })
    ellipsoid(b, hair, [0.047 * s, 1.73, 0.124], [0.03, 0.008, 0.012], [head], { segments: 8, rings: 4, tiltZ: -8 * s })
  }
  ellipsoid(b, skin, [0, 1.664, 0.14], [0.016, 0.022, 0.02], [head], { segments: 8, rings: 6 })
  ellipsoid(b, lips, [0, 1.618, 0.127], [0.024, 0.006, 0.01], [head], { segments: 8, rings: 4 })
  // Hair: a cap over the top, back and sides (not the face), a fringe, and long hair or none.
  if (look.hair !== 'none') {
    ellipsoid(b, hair, [0, 1.705, -0.008], [0.13, 0.142, 0.138], [head], { segments: 20, rings: 14, keep: (p) => p[1] > 1.742 || (p[2] < 0.035 && p[1] > 1.6) || (p[2] < 0.075 && p[1] > 1.675 && Math.abs(p[0]) > 0.1) })
    for (const [x, rot] of [[-0.055, 16], [0.0, 0], [0.058, -14]] as [number, number][]) {
      ellipsoid(b, hair, [x, 1.775, 0.1], [0.055, 0.03, 0.045], [head], { segments: 10, rings: 6, tiltX: 30, tiltZ: rot })
    }
    if (look.hair === 'long') ellipsoid(b, hair, [0, 1.56, -0.09], [0.12, 0.17, 0.06], [W('neck_01', 0.4), W('spine_03', 0.6)], { segments: 14, rings: 10 })
  }
  // Arms: sleeve, bracer, forearm, hand with a thumb. Shoulders get a leather pad.
  for (const s of [1, -1]) {
    const side = s > 0 ? 'l' : 'r'
    const sh = boneHead(`upperarm_${side}`)
    const el = boneHead(`lowerarm_${side}`)
    const wr = boneHead(`hand_${side}`)
    const at = (x: number): Vec3 => [x * s, sh[1], sh[2] + ((Math.abs(x) - Math.abs(sh[0])) / (Math.abs(wr[0]) - Math.abs(sh[0]))) * (wr[2] - sh[2])]
    const armW = (x: number) => blend(x, [[`upperarm_${side}`, Math.abs(el[0]) - 0.035], [`lowerarm_${side}`, Math.abs(el[0]) + 0.03], [`lowerarm_${side}`, Math.abs(wr[0]) - 0.02], [`hand_${side}`, Math.abs(wr[0]) + 0.02]])
    const arm: [number, number][] = [[0.16, 0.062], [0.24, 0.058], [0.34, 0.052], [0.43, 0.047], [0.48, 0.046], [0.56, 0.044]]
    tube(b, cloth, arm.map(([x, r]) => ({ at: at(x), r: [r, r * 1.05], w: armW(x) })), 12)
    tube(b, leather, ([[0.55, 0.049], [0.62, 0.047], [0.7, 0.042]] as [number, number][]).map(([x, r]) => ({ at: at(x), r: [r, r * 1.05], w: armW(x) })), 12)
    tube(b, skin, ([[0.69, 0.036], [0.74, 0.034]] as [number, number][]).map(([x, r]) => ({ at: at(x), r: [r, r], w: armW(x) })), 10)
    ellipsoid(b, skin, [0.795 * s, wr[1] - 0.004, wr[2] + 0.004], [0.06, 0.03, 0.046], [W(`hand_${side}`)], { segments: 12, rings: 8 })
    ellipsoid(b, skin, [0.762 * s, wr[1] - 0.004, wr[2] + 0.045], [0.026, 0.018, 0.018], [W(`hand_${side}`)], { segments: 8, rings: 6 })
    ellipsoid(b, leather, [0.2 * s, sh[1] + 0.03, sh[2] + 0.005], [0.085, 0.05, 0.085], [W(`upperarm_${side}`, 0.7), W('spine_03', 0.3)], { segments: 12, rings: 8 })
  }
  // Legs: trousers to the boots; boots with a cuff; shoes over the feet.
  for (const s of [1, -1]) {
    const side = s > 0 ? 'l' : 'r'
    const hip = boneHead(`thigh_${side}`)
    const knee = boneHead(`calf_${side}`)
    const ank = boneHead(`foot_${side}`)
    const at = (y: number): Vec3 => {
      const t = (hip[1] - y) / (hip[1] - ank[1])
      return [hip[0] + (ank[0] - hip[0]) * t, y, hip[2] + (ank[2] - hip[2]) * t]
    }
    const legW = (y: number) => blend(-y, [[`thigh_${side}`, -knee[1] - 0.035], [`calf_${side}`, -knee[1] + 0.035], [`calf_${side}`, -ank[1] - 0.03], [`foot_${side}`, -ank[1] + 0.03]]).map(([i, w]) => [i, w] as [number, number])
    const leg: [number, number][] = [[0.93, 0.07], [0.86, 0.08], [0.72, 0.074], [0.6, 0.064], [0.53, 0.058], [0.46, 0.056], [0.4, 0.052]]
    tube(b, pants, leg.map(([y, r]) => ({ at: at(y), r: [r, r * 1.05], w: legW(y) })), 12)
    const boot: [number, number][] = [[0.42, 0.066], [0.38, 0.062], [0.26, 0.055], [0.15, 0.05], [0.1, 0.049]]
    tube(b, boots, boot.map(([y, r]) => ({ at: at(y), r: [r, r * 1.08], w: legW(y) })), 12)
    tube(b, leather, [{ at: at(0.425), r: [0.071, 0.076], w: legW(0.425) }, { at: at(0.395), r: [0.069, 0.074], w: legW(0.395) }], 12, { open: true })
    const ball = boneHead(`ball_${side}`)
    ellipsoid(b, boots, [ank[0], 0.042, (ank[2] + ball[2]) / 2 + 0.025], [0.056, 0.046, 0.118], (p) => blend(p[2], [[`foot_${side}`, ank[2] + 0.02], [`ball_${side}`, ball[2] - 0.01]]), { segments: 14, rings: 8 })
  }
  // Cloak: a curved sheet over the back from the shoulders to the back of the knees, and a mantle.
  if (look.cloak) {
    const cloak = b.material({ name: 'Cloak', color: c.cloak, roughness: 0.88, metalness: 0, doubleSided: true })
    const rows = 7
    const cols = 11
    const verts: Vec3[] = []
    const weights: Weights[] = []
    const faces: number[][] = []
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1)
      const y = 1.45 - t * 0.83
      const rx = 0.2 + t * 0.15
      const rz = 0.13 + t * 0.1
      const zc = -0.015 - t * 0.08
      const w = blend(-y, [['spine_03', -1.43], ['cloak_01', -1.36], ['cloak_02', -1.13], ['cloak_03', -0.84]])
      for (let k = 0; k < cols; k++) {
        const a = ((k / (cols - 1)) * 2 - 1) * (Math.PI * 0.42)
        const wave = 0.008 * Math.sin(k * 1.7) * t
        verts.push([Math.sin(a) * rx, y, zc - Math.cos(a) * (rz + wave)])
        weights.push(w)
      }
    }
    for (let r = 0; r + 1 < rows; r++) for (let k = 0; k + 1 < cols; k++) {
      const a = r * cols + k
      faces.push([a, a + cols, a + cols + 1, a + 1])
    }
    b.add(cloak, verts, weights, faces)
    tube(b, cloak, [{ at: [0, 1.47, -0.01], r: [0.15, 0.115], w: [W('spine_03')] }, { at: [0, 1.42, -0.012], r: [0.205, 0.14], w: [W('spine_03')] }], 16, { open: true })
    ellipsoid(b, trim, [0.09, 1.455, 0.1], [0.018, 0.018, 0.01], [W('spine_03')], { segments: 8, rings: 6 })
    ellipsoid(b, trim, [-0.09, 1.455, 0.1], [0.018, 0.018, 0.01], [W('spine_03')], { segments: 8, rings: 6 })
  }
  // A sword in the right hand, pointing forward from the fist (clips turn the wrist).
  if (look.sword) {
    const metal = b.material({ name: 'Blade', color: c.metal, roughness: 0.28, metalness: 0.85 })
    const hand = boneHead('hand_r')
    const g: Vec3 = [-0.79, hand[1] - 0.004, hand[2] + 0.004]
    const hw = [W('hand_r')]
    tube(b, leather, [{ at: [g[0], g[1], g[2] - 0.08], r: [0.017, 0.017], w: hw }, { at: [g[0], g[1], g[2] + 0.07], r: [0.016, 0.016], w: hw }], 8)
    ellipsoid(b, trim, [g[0], g[1], g[2] - 0.095], [0.026, 0.026, 0.026], hw, { segments: 8, rings: 6 })
    tube(b, trim, [{ at: [g[0] - 0.09, g[1], g[2] + 0.08], r: [0.016, 0.02], w: hw }, { at: [g[0] + 0.09, g[1], g[2] + 0.08], r: [0.016, 0.02], w: hw }], 8)
    // The blade: flat (thin across X), tapering to a point.
    const blade: Vec3[] = []
    const z0 = g[2] + 0.09
    const len = 0.72
    const width = 0.026
    for (const [t, wd] of [[0, 1], [0.85, 0.85], [1, 0]] as [number, number][]) {
      blade.push([g[0], g[1] + width * wd, z0 + t * len], [g[0] - 0.007 * Math.max(wd, 0.15), g[1], z0 + t * len], [g[0], g[1] - width * wd, z0 + t * len], [g[0] + 0.007 * Math.max(wd, 0.15), g[1], z0 + t * len])
    }
    const faces: number[][] = [[3, 2, 1, 0]]
    for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) faces.push([r * 4 + k, r * 4 + ((k + 1) % 4), (r + 1) * 4 + ((k + 1) % 4), (r + 1) * 4 + k])
    b.add(metal, blade, blade.map(() => hw), faces, blade.map((p) => [g[0], g[1], p[2]] as Vec3))
  }
}

/** A skirt tube whose left side follows the left thigh a little and the right side the right one. */
function tubeWithSideWeights(b: BodyBuilder, material: string, rings: Ring[]): void {
  const segments = 16
  const inside: Vec3[] = []
  const verts: Vec3[] = []
  const weights: Weights[] = []
  const faces: number[][] = []
  rings.forEach((ring, r) => {
    const down = r / (rings.length - 1)
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2
      const x = Math.cos(a) * ring.r[0]
      const z = Math.sin(a) * ring.r[1]
      verts.push([ring.at[0] + x, ring.at[1], ring.at[2] + z])
      inside.push(ring.at)
      const leg = 0.45 * down
      const left = Math.max(0, x / ring.r[0])
      const right = Math.max(0, -x / ring.r[0])
      weights.push([W('pelvis', 1 - leg), W('thigh_l', leg * (0.25 + 0.75 * left)), W('thigh_r', leg * (0.25 + 0.75 * right))])
    }
  })
  for (let r = 0; r + 1 < rings.length; r++) for (let s = 0; s < segments; s++) {
    const a = r * segments + s
    const c = r * segments + ((s + 1) % segments)
    faces.push([a, a + segments, c + segments, c])
  }
  b.add(material, verts, weights, faces, inside)
}
