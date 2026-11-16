/**
 * Surface patterns for kit models: what turns a smooth shape into planks,
 * bark, leaves, shingles, bricks or cobbles. They only change light (and
 * sometimes the material) at a surface point, so every detail lands on the
 * look's own ramp steps: no new colors, no noise between frames.
 */
import { hash3, noise3, type Pattern, type PatternHit, type Vec3 } from './shapes'

const AXIS = { x: 0, y: 1, z: 2 } as const
type Axis = keyof typeof AXIS

const frac = (v: number) => v - Math.floor(v)

/** Boards running along `along`, `width` meters wide across `across`, with dark gaps and a little per-board variation. */
export function planks(across: Axis, width: number, options: { gap?: number; vary?: number; seed?: number; along?: Axis; joins?: number } = {}): Pattern {
  const a = AXIS[across]
  const gap = options.gap ?? 0.12
  const vary = options.vary ?? 0.05
  const seed = options.seed ?? 1
  const along: 0 | 1 | 2 | -1 = options.along ? AXIS[options.along] : -1
  return (p) => {
    const u = p[a] / width
    const board = Math.floor(u)
    const f = frac(u)
    if (f < gap) return -0.26
    if (along !== -1 && options.joins) {
      const j = (p[along] + hash3(board, 0, 0, seed) * options.joins) / options.joins
      if (frac(j) < 0.04) return -0.2
    }
    return (hash3(board, 7, 0, seed) - 0.5) * 2 * vary
  }
}

/** Bark: vertical grooves around a trunk's axis (y), broken by noise. */
export function bark(options: { grooves?: number; depth?: number; seed?: number } = {}): Pattern {
  const grooves = options.grooves ?? 7
  const depth = options.depth ?? 0.2
  const seed = options.seed ?? 3
  return (p) => {
    const ang = Math.atan2(p[2], p[0]) / (Math.PI * 2) + 0.5
    const v = frac(ang * grooves + noise3(p[0] * 3, p[1] * 2.2, p[2] * 3, seed) * 0.35)
    return v < 0.2 ? -depth : 0
  }
}

/** Leaves: the normal bends in clumps (lit tufts and shaded hollows), with a few dark gaps. */
export function leaves(options: { scale?: number; bend?: number; seed?: number; holes?: number } = {}): Pattern {
  const s = options.scale ?? 3.2
  const bend = options.bend ?? 0.75
  const seed = options.seed ?? 5
  const holes = options.holes ?? 0.1
  return (_p, _n, w): PatternHit => {
    const x = w[0] * s, y = w[1] * s, z = w[2] * s
    const b: Vec3 = [noise3(x, y, z, seed) * bend, noise3(x + 17, y, z, seed) * bend * 0.6, noise3(x, y + 31, z, seed) * bend]
    const hole = noise3(x * 1.7, y * 1.7, z * 1.7, seed + 9)
    return { bend: b, light: hole > 1 - holes * 2 ? -0.28 : 0 }
  }
}

/** Roof shingles: rows across the slope (local y), staggered joins. */
export function shingles(options: { row?: number; width?: number; seed?: number; along?: Axis } = {}): Pattern {
  const row = options.row ?? 0.32
  const width = options.width ?? 0.45
  const seed = options.seed ?? 2
  const along = AXIS[options.along ?? 'x']
  return (p) => {
    const r = p[1] / row
    const ri = Math.floor(r)
    if (frac(r) > 0.82) return -0.3
    const c = (p[along] + (ri % 2) * width * 0.5) / width
    if (frac(c) < 0.06) return -0.16
    return (hash3(Math.floor(c), ri, 0, seed) - 0.5) * 0.08
  }
}

/** Thatch: soft horizontal bands and straw streaks. */
export function thatch(options: { row?: number; seed?: number } = {}): Pattern {
  const row = options.row ?? 0.3
  const seed = options.seed ?? 4
  return (p) => {
    const f = frac(p[1] / row)
    const streak = noise3(p[0] * 9, p[1] * 1.5, p[2] * 9, seed)
    return (f > 0.85 ? -0.22 : 0) + streak * 0.06
  }
}

/** Bricks on a wall facing z (local x, y). */
export function bricks(options: { w?: number; h?: number; mortar?: string; seed?: number; axis?: Axis } = {}): Pattern {
  const bw = options.w ?? 0.5
  const bh = options.h ?? 0.22
  const seed = options.seed ?? 6
  const ax = AXIS[options.axis ?? 'x']
  return (p, n) => {
    // Side faces use z as their horizontal.
    const hz = Math.abs(n[0]) > 0.7 ? p[2] : p[ax]
    const r = p[1] / bh
    const ri = Math.floor(r)
    const c = (hz + (ri % 2) * bw * 0.5) / bw
    if (frac(r) < 0.12 || frac(c) < 0.06) return options.mortar ? { mat: options.mortar } : -0.28
    return (hash3(Math.floor(c), ri, 0, seed) - 0.5) * 0.1
  }
}

/** Rounded stones (cobbles, stone walls): cells of a jittered grid with dark joints and rounded light. */
export function stones(options: { size?: number; seed?: number; joint?: number; plane?: 'xy' | 'xz' | 'auto' } = {}): Pattern {
  const size = options.size ?? 0.35
  const seed = options.seed ?? 8
  const joint = options.joint ?? 0.16
  return (p, n) => {
    let u: number, v: number
    const plane = options.plane ?? 'auto'
    if (plane === 'xz' || (plane === 'auto' && Math.abs(n[1]) > 0.7)) [u, v] = [p[0], p[2]]
    else if (Math.abs(n[0]) > 0.7) [u, v] = [p[2], p[1]]
    else [u, v] = [p[0], p[1]]
    u /= size
    v /= size
    const ui = Math.floor(u), vi = Math.floor(v)
    let d1 = 9, d2 = 9, id = 0
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ui + dx + hash3(ui + dx, vi + dy, 1, seed) * 0.8 + 0.1
        const cy = vi + dy + hash3(ui + dx, vi + dy, 2, seed) * 0.8 + 0.1
        const d = Math.hypot(u - cx, v - cy)
        if (d < d1) {
          d2 = d1
          d1 = d
          id = hash3(ui + dx, vi + dy, 3, seed)
        } else if (d < d2) d2 = d
      }
    }
    const edge = d2 - d1
    if (edge < joint) return -0.3
    return (id - 0.5) * 0.12 + Math.min(0.08, (edge - joint) * 0.2)
  }
}

/** Soft rock: broad facets from noise. */
export function rocky(options: { scale?: number; seed?: number; bend?: number } = {}): Pattern {
  const s = options.scale ?? 2.2
  const seed = options.seed ?? 11
  const bend = options.bend ?? 0.45
  return (_p, _n, w) => {
    const x = w[0] * s, y = w[1] * s, z = w[2] * s
    // Quantized noise reads as chiselled facets.
    const q = (v: number) => Math.round(v * 3) / 3
    return { bend: [q(noise3(x, y, z, seed)) * bend, q(noise3(x + 5, y, z, seed)) * bend * 0.5, q(noise3(x, y + 9, z, seed)) * bend] }
  }
}

/** Horizontal bands of another material (barrel hoops, belts, trims) at given local heights. */
export function bands(mat: string, at: readonly number[], width: number, base?: Pattern): Pattern {
  return (p, n, w) => {
    for (const y of at) if (Math.abs(p[1] - y) < width / 2) return { mat, light: Math.abs(p[1] - y) > width * 0.35 ? -0.1 : 0 }
    return base ? base(p, n, w) : null
  }
}

/** Combines patterns: the first that returns a material wins it; light adds up. */
export function combine(...patterns: Pattern[]): Pattern {
  return (p, n, w) => {
    let light = 0
    let mat: string | undefined
    let bend: Vec3 | undefined
    for (const f of patterns) {
      const r = f(p, n, w)
      if (r === null) continue
      if (typeof r === 'number') light += r
      else {
        light += r.light ?? 0
        mat ??= r.mat
        if (r.bend) bend = bend ? [bend[0] + r.bend[0], bend[1] + r.bend[1], bend[2] + r.bend[2]] : r.bend
      }
    }
    return { light, mat, bend }
  }
}

/** Fine speckle (dirt on stone, grain on wood): small light changes. */
export function speckle(amount = 0.08, scale = 8, seed = 13): Pattern {
  return (_p, _n, w) => (hash3(Math.floor(w[0] * scale), Math.floor(w[1] * scale), Math.floor(w[2] * scale), seed) > 0.82 ? -amount : 0)
}
