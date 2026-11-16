/**
 * Splat clouds made from analytic shapes, the way a trained capture looks:
 * surfaces covered by flat, overlapping, mostly opaque discs, plus the faults
 * real captures have (floaters in mid-air, thin fog, a far background).
 * Collision, the shaping tools and the light probes are developed and tested
 * on these (the true surface is known, so the error can be measured); the
 * benchmark makes large ones. Deterministic for a given seed.
 */
import { createCloud, type SplatCloud } from '../data'

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type V3 = [number, number, number]

/** Builder: collects splats, then makes a cloud. */
export class CloudBuilder {
  private cap = 1024
  private n = 0
  private p = new Float32Array(this.cap * 3)
  private s = new Float32Array(this.cap * 3)
  private r = new Float32Array(this.cap * 4)
  private c = new Float32Array(this.cap * 3)
  private o = new Float32Array(this.cap)
  readonly random: () => number

  constructor(seed = 1) {
    this.random = rng(seed)
  }

  get count(): number {
    return this.n
  }

  private grow(): void {
    this.cap *= 2
    const g = (a: Float32Array, k: number) => {
      const b = new Float32Array(this.cap * k)
      b.set(a)
      return b
    }
    this.p = g(this.p, 3)
    this.s = g(this.s, 3)
    this.r = g(this.r, 4)
    this.c = g(this.c, 3)
    this.o = g(this.o, 1)
  }

  add(position: V3, scale: V3, rotation: [number, number, number, number], color: V3, opacity: number): void {
    if (this.n === this.cap) this.grow()
    const i = this.n++
    this.p.set(position, i * 3)
    this.s.set(scale, i * 3)
    this.r.set(rotation, i * 4)
    this.c.set(color, i * 3)
    this.o[i] = opacity
  }

  /**
   * Like a trained capture rather than a clean one: each disc moved along its
   * normal by up to `fuzz` metres, its normal turned by up to `tilt` radians,
   * its opacity spread lower.
   */
  fuzz = 0
  tilt = 0

  /** A flat disc at `position` whose thin axis is `normal`. */
  disc(position: V3, normal: V3, radius: number, color: V3, opacity = 0.92, thickness = 0.08): void {
    if (this.fuzz || this.tilt) {
      const r = this.random
      const off = (r() + r() + r() - 1.5) * (this.fuzz / 1.5)
      position = [position[0] + normal[0] * off, position[1] + normal[1] * off, position[2] + normal[2] * off]
      normal = normalize([normal[0] + (r() - 0.5) * 2 * this.tilt, normal[1] + (r() - 0.5) * 2 * this.tilt, normal[2] + (r() - 0.5) * 2 * this.tilt])
      opacity = opacity * (0.25 + r() * 0.75)
    }
    const q = quatFromZ(normal)
    // A little spin about the normal and a little size jitter, like trained splats.
    const k = 0.75 + this.random() * 0.5
    this.add(position, [radius * k, radius * (0.6 + this.random() * 0.5), radius * thickness], q, color, opacity)
  }

  /**
   * Covers a parallelogram (origin + u * a + v * b, a and b in 0..1) with
   * discs about `spacing` apart, with normal `n`, coloured by `color(a, b)`.
   */
  quad(origin: V3, u: V3, v: V3, spacing: number, color: (a: number, b: number) => V3, opacity = 0.92): void {
    const lu = Math.hypot(...u)
    const lv = Math.hypot(...v)
    const nu = Math.max(1, Math.round(lu / spacing))
    const nv = Math.max(1, Math.round(lv / spacing))
    const n = normalize(cross(u, v))
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = (i + 0.2 + this.random() * 0.6) / nu
        const b = (j + 0.2 + this.random() * 0.6) / nv
        const pos: V3 = [origin[0] + u[0] * a + v[0] * b, origin[1] + u[1] * a + v[1] * b, origin[2] + u[2] * a + v[2] * b]
        this.disc(pos, n, spacing * 0.75, jitter(color(a, b), this.random, 0.04), opacity)
      }
    }
  }

  /** An axis-aligned box's six faces (or the ones listed). */
  box(min: V3, max: V3, spacing: number, color: (face: string, a: number, b: number) => V3, faces = 'xXyYzZ'): void {
    const [x0, y0, z0] = min
    const [x1, y1, z1] = max
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0
    if (faces.includes('y')) this.quad([x0, y0, z0], [dx, 0, 0], [0, 0, dz], spacing, (a, b) => color('y', a, b))
    if (faces.includes('Y')) this.quad([x0, y1, z0], [0, 0, dz], [dx, 0, 0], spacing, (a, b) => color('Y', a, b))
    if (faces.includes('x')) this.quad([x0, y0, z0], [0, 0, dz], [0, dy, 0], spacing, (a, b) => color('x', a, b))
    if (faces.includes('X')) this.quad([x1, y0, z0], [0, dy, 0], [0, 0, dz], spacing, (a, b) => color('X', a, b))
    if (faces.includes('z')) this.quad([x0, y0, z0], [0, dy, 0], [dx, 0, 0], spacing, (a, b) => color('z', a, b))
    if (faces.includes('Z')) this.quad([x0, y0, z1], [dx, 0, 0], [0, dy, 0], spacing, (a, b) => color('Z', a, b))
  }

  /** Floaters: small opaque-ish blobs scattered in a box (the bad splats of real captures). */
  floaters(count: number, min: V3, max: V3): void {
    for (let i = 0; i < count; i++) {
      const pos: V3 = [lerp(min[0], max[0], this.random()), lerp(min[1], max[1], this.random()), lerp(min[2], max[2], this.random())]
      const s = 0.02 + this.random() * 0.06
      this.add(pos, [s, s * (0.5 + this.random()), s], randomQuat(this.random), [this.random(), this.random(), this.random()], 0.3 + this.random() * 0.6)
    }
  }

  /** Thin fog: big, nearly transparent blobs. */
  fog(count: number, min: V3, max: V3, color: V3 = [0.8, 0.8, 0.85]): void {
    for (let i = 0; i < count; i++) {
      const pos: V3 = [lerp(min[0], max[0], this.random()), lerp(min[1], max[1], this.random()), lerp(min[2], max[2], this.random())]
      const s = 0.3 + this.random() * 0.6
      this.add(pos, [s, s, s], randomQuat(this.random), color, 0.015 + this.random() * 0.03)
    }
  }

  build(): SplatCloud {
    const n = this.n
    const cloud = createCloud(0)
    cloud.count = n
    cloud.positions = this.p.slice(0, n * 3)
    cloud.scales = this.s.slice(0, n * 3)
    cloud.rotations = this.r.slice(0, n * 4)
    cloud.colors = this.c.slice(0, n * 3)
    cloud.opacities = this.o.slice(0, n)
    return cloud
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function normalize(a: V3): V3 {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

function jitter(c: V3, random: () => number, amount: number): V3 {
  return [clamp01(c[0] + (random() - 0.5) * amount), clamp01(c[1] + (random() - 0.5) * amount), clamp01(c[2] + (random() - 0.5) * amount)]
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/** Quaternion (x, y, z, w) turning +Z onto `n`. */
export function quatFromZ(n: V3): [number, number, number, number] {
  const [x, y, z] = normalize(n)
  if (z < -0.999999) return [1, 0, 0, 0]
  const w = 1 + z
  const l = Math.hypot(-y, x, 0, w)
  return [-y / l, x / l, 0, w / l]
}

function randomQuat(random: () => number): [number, number, number, number] {
  const u1 = random(), u2 = random() * Math.PI * 2, u3 = random() * Math.PI * 2
  const a = Math.sqrt(1 - u1), b = Math.sqrt(u1)
  return [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)]
}

export interface RoomOptions {
  seed?: number
  /** Disc spacing (m): smaller is more splats. */
  spacing?: number
  width?: number
  depth?: number
  height?: number
  /** Light level of the room's surfaces (0.15 dim .. 1 bright). */
  brightness?: number
  ceiling?: boolean
  table?: boolean
  floaters?: number
  fog?: number
  /** A bright window on the +X wall (light comes from there). */
  window?: boolean
  /** A wall across the room at x = 0 with a 1.2 m doorway at the +Z end. */
  partition?: boolean
  /** Colour of the room's light (multiplies every surface), e.g. [1, 0.75, 0.45] for warm lamps. */
  light?: [number, number, number]
  /** Trained-capture faults: fuzzy surfaces (m), haze on the floor, patches of floor sunk this far (m). */
  trained?: { fuzz: number; sunk: number }
}

/** The analytic room `room()` makes (floor at y = 0, centred on x and z). */
export interface RoomShape {
  width: number
  depth: number
  height: number
  table: { min: V3; max: V3 } | null
}

/** A room: floor at y = 0, four walls, an optional ceiling, a table, floaters and fog. */
export function room(options: RoomOptions = {}): { cloud: SplatCloud; shape: RoomShape } {
  const b = new CloudBuilder(options.seed ?? 7)
  if (options.trained) {
    b.fuzz = options.trained.fuzz
    b.tilt = 0.25
  }
  const sp = options.spacing ?? 0.06
  const W = options.width ?? 6, D = options.depth ?? 5, H = options.height ?? 2.6
  const k = options.brightness ?? 0.8
  const x0 = -W / 2, x1 = W / 2, z0 = -D / 2, z1 = D / 2
  const floor = (a: number, c: number): V3 => {
    // Planks: stripes of warm wood.
    const plank = Math.floor(a * W * 5) % 2 ? 0.92 : 1
    void c
    return [0.55 * k * plank * L[0], 0.38 * k * plank * L[1], 0.24 * k * plank * L[2]]
  }
  const L = options.light ?? [1, 1, 1]
  const wall: V3 = [0.82 * k * L[0], 0.78 * k * L[1], 0.7 * k * L[2]]
  b.quad([x0, 0, z0], [0, 0, D], [W, 0, 0], sp, floor)
  if (options.trained) {
    // Textureless patches the trainer put too low, and low haze lying on the floor.
    const sunk = options.trained.sunk
    for (const [cx, cz] of [[-1.8, 1.2], [1.6, -1.4]] as const) b.quad([cx - 0.6, -sunk, cz - 0.6], [0, 0, 1.2], [1.2, 0, 0], sp, floor)
    b.fog(1500, [x0, 0.15, z0], [x1, 0.5, z1], [0.5, 0.4, 0.3])
  }
  b.quad([x0, 0, z0], [W, 0, 0], [0, H, 0], sp, () => wall)
  b.quad([x0, 0, z1], [0, H, 0], [W, 0, 0], sp, () => wall)
  b.quad([x0, 0, z0], [0, H, 0], [0, 0, D], sp, () => wall)
  const win = options.window ?? true
  b.quad([x1, 0, z0], [0, 0, D], [0, H, 0], sp, (a, c) => {
    // The window: a bright patch in the middle of the +X wall.
    if (win && a > 0.3 && a < 0.7 && c > 0.35 && c < 0.85) return [Math.min(1, 1.6 * k), Math.min(1, 1.55 * k), Math.min(1, 1.4 * k)]
    return wall
  })
  if (options.partition) {
    // Both faces of a 12 cm wall, from the -Z wall to 1.2 m short of the +Z wall.
    const len = D - 1.2
    b.quad([-0.06, 0, z0], [0, H, 0], [0, 0, len], sp, () => wall)
    b.quad([0.06, 0, z0], [0, 0, len], [0, H, 0], sp, () => wall)
    b.quad([-0.06, 0, z0 + len], [0.12, 0, 0], [0, H, 0], sp, () => wall)
  }
  if (options.ceiling ?? true) b.quad([x0, H, z0], [W, 0, 0], [0, 0, D], sp * 1.5, () => [0.9 * k, 0.9 * k, 0.88 * k], 0.85)
  let table: RoomShape['table'] = null
  if (options.table ?? true) {
    const top: V3 = [0.35 * k, 0.22 * k, 0.12 * k]
    const t0: V3 = [-0.6, 0.72, -0.4], t1: V3 = [0.6, 0.78, 0.4]
    b.box(t0, t1, sp * 0.8, () => top)
    for (const [lx, lz] of [[-0.55, -0.35], [0.55, -0.35], [-0.55, 0.35], [0.55, 0.35]] as const) {
      b.box([lx - 0.03, 0, lz - 0.03], [lx + 0.03, 0.72, lz + 0.03], 0.03, () => top, 'xXzZ')
    }
    table = { min: [t0[0], 0, t0[2]], max: t1 }
  }
  b.floaters(options.floaters ?? 300, [x0 + 0.3, 0.4, z0 + 0.3], [x1 - 0.3, H - 0.3, z1 - 0.3])
  b.fog(options.fog ?? 120, [x0, 0.2, z0], [x1, H, z1])
  return { cloud: b.build(), shape: { width: W, depth: D, height: H, table } }
}

export interface StairsShape {
  rise: number
  run: number
  steps: number
  /** Where the flight starts (x of the first riser) and its width (z from -w/2 to w/2). */
  x0: number
  width: number
}

/** A floor with a flight of stairs up to a landing, inside low walls. */
export function stairs(options: { seed?: number; spacing?: number; steps?: number; rise?: number; run?: number } = {}): { cloud: SplatCloud; shape: StairsShape } {
  const b = new CloudBuilder(options.seed ?? 11)
  const sp = options.spacing ?? 0.05
  const steps = options.steps ?? 8
  const rise = options.rise ?? 0.17
  const run = options.run ?? 0.3
  const width = 1.6
  const x0 = -0.5
  const stone: V3 = [0.6, 0.6, 0.58]
  b.quad([-4, 0, -3], [0, 0, 6], [4 + x0 + 0.001, 0, 0], sp, () => [0.45, 0.42, 0.38])
  for (let i = 0; i < steps; i++) {
    const x = x0 + i * run
    const y = i * rise
    // Riser then tread.
    b.quad([x, y, -width / 2], [0, rise, 0], [0, 0, width], sp, () => stone)
    b.quad([x, y + rise, -width / 2], [0, 0, width], [run, 0, 0], sp, () => stone)
  }
  const top = steps * rise
  const xl = x0 + steps * run
  b.quad([xl, top, -width / 2], [0, 0, width], [3, 0, 0], sp, () => stone)
  // Side walls of the flight, down to the floor.
  b.quad([x0, 0, -width / 2], [steps * run + 3, 0, 0], [0, top + 1, 0], sp * 1.4, () => [0.7, 0.68, 0.62])
  b.quad([x0, 0, width / 2], [0, top + 1, 0], [steps * run + 3, 0, 0], sp * 1.4, () => [0.7, 0.68, 0.62])
  b.floaters(80, [-3, 0.5, -2.5], [2, 2.5, 2.5])
  return { cloud: b.build(), shape: { rise, run, steps, x0, width } }
}

/** The height of the analytic hillside at (x, z). */
export function hillHeight(x: number, z: number): number {
  return 1.6 * Math.sin(x * 0.18) * Math.cos(z * 0.15) + 0.04 * x * x * 0.1 + 0.6 * Math.sin(x * 0.5 + z * 0.3)
}

/** An outdoor capture: a hillside heightfield, a few boulders, a sky of far faint blobs. */
export function hillside(options: { seed?: number; spacing?: number; size?: number; sky?: boolean } = {}): { cloud: SplatCloud; size: number } {
  const b = new CloudBuilder(options.seed ?? 5)
  const sp = options.spacing ?? 0.12
  const size = options.size ?? 30
  const n = Math.round(size / sp)
  const h = size / 2
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = -h + (i + 0.2 + b.random() * 0.6) * sp
      const z = -h + (j + 0.2 + b.random() * 0.6) * sp
      const y = hillHeight(x, z)
      const e = 0.01
      const nx = -(hillHeight(x + e, z) - hillHeight(x - e, z)) / (2 * e)
      const nz = -(hillHeight(x, z + e) - hillHeight(x, z - e)) / (2 * e)
      const g = 0.35 + 0.15 * Math.sin(x * 1.3) * Math.cos(z * 0.7)
      b.disc([x, y, z], normalize([nx, 1, nz]), sp * 0.75, [0.25 * g * 2, 0.45 * g * 2, 0.15 * g * 2])
    }
  }
  if (options.sky ?? true) {
    // A dome of big, faint, bright-blue splats far away (what a capture of the sky looks like).
    for (let i = 0; i < 1500; i++) {
      const a = b.random() * Math.PI * 2
      const el = 0.1 + b.random() * 1.2
      const r = 60 + b.random() * 30
      const s = 3 + b.random() * 4
      b.add([Math.cos(a) * Math.cos(el) * r, Math.sin(el) * r, Math.sin(a) * Math.cos(el) * r], [s, s, s * 0.6], quatFromZ([0, 1, 0]), [0.55, 0.7, 0.95], 0.4)
    }
  }
  b.floaters(150, [-h, 1, -h], [h, 6, h])
  return { cloud: b.build(), size }
}

/** A statue: a pedestal and a sphere on a small floor patch (an object scan). */
export function statue(options: { seed?: number; spacing?: number } = {}): SplatCloud {
  const b = new CloudBuilder(options.seed ?? 3)
  const sp = options.spacing ?? 0.03
  b.quad([-1, 0, -1], [0, 0, 2], [2, 0, 0], sp * 1.5, () => [0.5, 0.5, 0.5])
  b.box([-0.3, 0, -0.3], [0.3, 0.9, 0.3], sp, () => [0.85, 0.82, 0.75])
  const R = 0.35
  const count = Math.round((4 * Math.PI * R * R) / (sp * sp))
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count
    const r = Math.sqrt(1 - y * y)
    const t = i * Math.PI * (3 - Math.sqrt(5))
    const n: V3 = [Math.cos(t) * r, y, Math.sin(t) * r]
    b.disc([n[0] * R, 0.9 + R + n[1] * R, n[2] * R], n, sp * 0.8, [0.9, 0.86, 0.8])
  }
  return b.build()
}

/** Many splats (for the benchmark): rooms side by side until `count` splats. */
export function bigWorld(count: number, seed = 1): SplatCloud {
  const b = new CloudBuilder(seed)
  // Spacing chosen so a 6 x 5 room is about 30k splats; rows of rooms 7 m apart.
  const sp = 0.06
  let r = 0
  while (b.count < count) {
    const ox = (r % 8) * 7, oz = Math.floor(r / 8) * 6
    const W = 6, D = 5, H = 2.6
    b.quad([ox - W / 2, 0, oz - D / 2], [0, 0, D], [W, 0, 0], sp, () => [0.5, 0.4, 0.3])
    b.quad([ox - W / 2, 0, oz - D / 2], [W, 0, 0], [0, H, 0], sp, () => [0.8, 0.78, 0.7])
    b.quad([ox - W / 2, 0, oz + D / 2], [0, H, 0], [W, 0, 0], sp, () => [0.8, 0.78, 0.7])
    b.quad([ox - W / 2, 0, oz - D / 2], [0, H, 0], [0, 0, D], sp, () => [0.8, 0.78, 0.7])
    b.box([ox - 0.6, 0.72, oz - 0.4], [ox + 0.6, 0.78, oz + 0.4], sp, () => [0.4, 0.25, 0.15])
    b.floaters(100, [ox - 2.5, 0.4, oz - 2], [ox + 2.5, 2.2, oz + 2])
    r++
  }
  const cloud = b.build()
  if (cloud.count > count) {
    // Trim to exactly `count`.
    return { ...cloud, count, positions: cloud.positions.subarray(0, count * 3), scales: cloud.scales.subarray(0, count * 3), rotations: cloud.rotations.subarray(0, count * 4), colors: cloud.colors.subarray(0, count * 3), opacities: cloud.opacities.subarray(0, count) }
  }
  return cloud
}
