/**
 * Brushes: the same code runs for a person dragging in the viewport and for
 * agent operations. A stroke is a series of dabs spaced along the pointer's
 * path (so a fast drag is as smooth as a slow one); each dab changes the
 * samples inside its circle by its falloff.
 */
import { MAX_COVER_TYPES, MAX_LAYERS } from './format'
import type { SampleRect, TerrainData } from './data'
import type { TerrainEdit } from './history'
import { erodeRegion } from './erode'
import { Noise2D, clamp01, smoothstep } from './noise'

export const SCULPT_TOOLS = ['raise', 'lower', 'smooth', 'flatten', 'set', 'ramp', 'noise', 'erode', 'stamp'] as const
export type SculptTool = (typeof SCULPT_TOOLS)[number]
export const STAMP_SHAPES = ['mountain', 'hill', 'crater', 'plateau', 'valley', 'ridge'] as const
export type StampShape = (typeof STAMP_SHAPES)[number]

export interface BrushShape {
  /** Meters. */
  radius: number
  /** 0..1 (how much one dab does). */
  strength: number
  /** 0 hard edge .. 1 soft all the way from the center. */
  falloff: number
}

/**
 * Brush weight at `t` = distance / radius: 1 inside the hard core, then a
 * smooth fall to 0 at the rim.
 */
export function falloffWeight(t: number, falloff: number): number {
  if (t >= 1) return 0
  const core = 1 - clamp01(falloff)
  if (t <= core) return 1
  const u = (t - core) / (1 - core)
  // Smoothstep from the core to the rim (no crease at either end).
  return 1 - u * u * (3 - 2 * u)
}

// --- strokes -------------------------------------------------------------------------------

export interface Dab {
  x: number
  z: number
  /** Pen pressure 0..1 (1 for a mouse). */
  pressure: number
}

/**
 * Turns pointer samples into evenly spaced dabs (`spacing` x radius apart),
 * interpolating position and pressure, so the result depends on the path,
 * not on how fast it was drawn.
 */
export class StrokePath {
  private last: Dab | null = null
  private carry = 0

  constructor(private readonly spacing: () => number) {}

  /** Dabs for the pointer moving to (x, z). The first call yields one dab at the start. */
  to(x: number, z: number, pressure = 1): Dab[] {
    const last = this.last
    if (!last) {
      this.last = { x, z, pressure }
      return [{ x, z, pressure }]
    }
    const step = Math.max(1e-3, this.spacing())
    const dx = x - last.x
    const dz = z - last.z
    const length = Math.hypot(dx, dz)
    const out: Dab[] = []
    let d = step - this.carry
    while (d <= length) {
      const t = d / length
      out.push({ x: last.x + dx * t, z: last.z + dz * t, pressure: last.pressure + (pressure - last.pressure) * t })
      d += step
    }
    this.carry = length - (d - step)
    this.last = { x, z, pressure }
    return out
  }
}

// --- sculpting -------------------------------------------------------------------------------

export interface SculptOptions extends BrushShape {
  tool: SculptTool
  /** Lower instead of raise, dig instead of stamp, sharpen instead of smooth... (Shift). */
  invert?: boolean
  /** flatten: the height under the first click; set: the chosen height (meters). */
  target?: number
  /** ramp: the stroke's start and end with their heights. */
  ramp?: { ax: number; az: number; ah: number; bx: number; bz: number; bh: number }
  stamp?: StampShape
  /** noise: feature size in meters. */
  noiseScale?: number
  seed?: number
  /** Heights stay within (the document's range). */
  limits?: [number, number]
  /** raise / lower: 0..1 ragged, natural edges (shorelines, banks) instead of a clean circle. */
  noiseEdge?: number
}

const noiseCache = new Map<number, Noise2D>()
export function noiseFor(seed: number): Noise2D {
  let noise = noiseCache.get(seed)
  if (!noise) {
    if (noiseCache.size > 32) noiseCache.clear()
    noiseCache.set(seed, (noise = new Noise2D(seed)))
  }
  return noise
}

/** Height change per dab at full strength for a radius (meters): bigger brushes move more ground. */
export function dabAmount(radius: number, strength: number): number {
  return strength * strength * Math.max(0.05, radius * 0.06)
}

/** Applies one sculpt dab. Returns the samples changed. */
export function sculptDab(data: TerrainData, edit: TerrainEdit | null, dab: Dab, o: SculptOptions): SampleRect | null {
  const radius = Math.max(data.cell * 0.75, o.radius)
  const ragged = (o.tool === 'raise' || o.tool === 'lower') && (o.noiseEdge ?? 0) > 0 ? clamp01(o.noiseEdge!) : 0
  const rect = data.rectAround(dab.x, dab.z, radius * (ragged ? 1.35 : 1))
  if (!rect) return null
  edit?.capture('h', rect)
  const { heights, n } = data
  const strength = clamp01(o.strength) * clamp01(dab.pressure)
  const lo = o.limits?.[0] ?? -1e6
  const hi = o.limits?.[1] ?? 1e6
  const clampH = (v: number) => (v < lo ? lo : v > hi ? hi : v)

  if (o.tool === 'erode') {
    erodeRegion(data, rect, dab.x, dab.z, radius, o.falloff, strength, o.seed ?? 1)
    data.touch('h', rect)
    return rect
  }

  let source: Float32Array | null = null
  let sw = 0
  if (o.tool === 'smooth') {
    // Blur a copy of the region (box blur, radius from the brush size), then blend towards it.
    sw = rect.x1 - rect.x0
    const sh = rect.z1 - rect.z0
    const k = Math.max(1, Math.round((radius / data.cell) * 0.12))
    source = boxBlur(heights, n, rect, k)
    if (o.invert) {
      // Sharpen: push away from the blur.
      for (let z = 0; z < sh; z++) for (let x = 0; x < sw; x++) {
        const i = (rect.z0 + z) * n + rect.x0 + x
        source[z * sw + x] = heights[i]! * 2 - source[z * sw + x]!
      }
    }
  }
  const amount = dabAmount(radius, strength)
  const noise = o.tool === 'noise' ? noiseFor(o.seed ?? 7) : null
  const noiseScale = Math.max(data.cell * 2, o.noiseScale ?? radius * 0.35)

  for (let iz = rect.z0; iz < rect.z1; iz++) {
    const z = data.sampleZ(iz)
    for (let ix = rect.x0; ix < rect.x1; ix++) {
      const x = data.sampleX(ix)
      let t = Math.hypot(x - dab.x, z - dab.z) / radius
      if (ragged) t = raggedT(t, ragged, radius, x, z, o.seed ?? 11)
      if (t >= 1 && o.tool !== 'ramp') continue
      let w = falloffWeight(t, o.falloff)
      const i = iz * n + ix
      const h = heights[i]!
      let next = h
      switch (o.tool) {
        case 'raise':
        case 'lower': {
          const sign = (o.tool === 'lower') !== !!o.invert ? -1 : 1
          next = h + sign * amount * w
          break
        }
        case 'smooth':
          next = h + (source![(iz - rect.z0) * sw + ix - rect.x0]! - h) * clamp01(w * strength * 0.9)
          break
        case 'flatten':
        case 'set': {
          const target = o.target ?? h
          // Shift: only cut down to the target (keep what is lower).
          if (o.invert && h < target) break
          next = h + (target - h) * clamp01(w * strength)
          break
        }
        case 'ramp': {
          const r = o.ramp
          if (!r) break
          const sx = r.bx - r.ax
          const sz = r.bz - r.az
          const len2 = sx * sx + sz * sz || 1e-9
          const u = ((x - r.ax) * sx + (z - r.az) * sz) / len2
          if (u < -0.02 || u > 1.02) break
          const px = r.ax + sx * clamp01(u)
          const pz = r.az + sz * clamp01(u)
          const d = Math.hypot(x - px, z - pz) / radius
          if (d >= 1) break
          w = falloffWeight(d, o.falloff)
          const target = r.ah + (r.bh - r.ah) * clamp01(u)
          next = h + (target - h) * clamp01(w * strength * 1.25)
          break
        }
        case 'noise': {
          const v = noise!.fbm(x / noiseScale, z / noiseScale, 4)
          next = h + v * amount * 1.5 * w * (o.invert ? -1 : 1)
          break
        }
        case 'stamp':
          next = h + stampHeight(o.stamp ?? 'mountain', t, x - dab.x, z - dab.z, radius, o.seed ?? 3) * strength * radius * 0.5 * (o.invert ? -1 : 1)
          break
      }
      heights[i] = clampH(next)
    }
  }
  data.touch('h', rect)
  return rect
}

/**
 * Shapes of the stamp brush, as a height in units of the stamp's height at
 * normalized distance `t` from its center (0 at the rim).
 */
export function stampHeight(shape: StampShape, t: number, dx: number, dz: number, radius: number, seed: number): number {
  if (t >= 1) return 0
  const noise = noiseFor(seed)
  const rough = noise.fbm(dx / (radius * 0.35), dz / (radius * 0.35), 4)
  switch (shape) {
    case 'mountain': {
      const ridges = noise.ridged(dx / (radius * 0.45) + 3.1, dz / (radius * 0.45) - 1.7, 5)
      const cone = Math.pow(1 - t, 1.6)
      return cone * (0.75 + 0.5 * ridges) + rough * 0.06 * (1 - t)
    }
    case 'hill':
      return (Math.cos(t * Math.PI) * 0.5 + 0.5) * 0.45 * (1 + rough * 0.15)
    case 'plateau': {
      const top = 1 - smoothstep(0.55, 0.85, t + rough * 0.06)
      return top * 0.5
    }
    case 'crater': {
      const rim = Math.exp(-(((t - 0.7) / 0.14) ** 2)) * 0.35
      const bowl = -(1 - smoothstep(0, 0.72, t)) * 0.45
      return rim + bowl + rough * 0.03
    }
    case 'valley':
      return -(Math.cos(t * Math.PI) * 0.5 + 0.5) * 0.4 * (1 + rough * 0.1)
    case 'ridge': {
      // A ridge along X: narrow across, long along.
      const across = Math.abs(dz) / radius
      const along = Math.abs(dx) / radius
      if (across >= 0.45 || along >= 1) return 0
      return (1 - smoothstep(0, 0.45, across)) * (1 - smoothstep(0.5, 1, along)) * (0.7 + 0.3 * noise.ridged(dx / (radius * 0.3), dz / (radius * 0.3), 4))
    }
  }
}

/** Box blur of a region (with a margin of clamped samples), returned as a w x h array. */
export function boxBlur(heights: Float32Array, n: number, rect: SampleRect, k: number): Float32Array {
  const w = rect.x1 - rect.x0
  const h = rect.z1 - rect.z0
  const pad = k
  const pw = w + 2 * pad
  const ph = h + 2 * pad
  const src = new Float32Array(pw * ph)
  for (let z = 0; z < ph; z++) {
    const iz = Math.min(n - 1, Math.max(0, rect.z0 - pad + z))
    for (let x = 0; x < pw; x++) {
      const ix = Math.min(n - 1, Math.max(0, rect.x0 - pad + x))
      src[z * pw + x] = heights[iz * n + ix]!
    }
  }
  const tmp = new Float32Array(pw * ph)
  const size = 2 * k + 1
  // Horizontal.
  for (let z = 0; z < ph; z++) {
    let sum = 0
    for (let x = -k; x <= k; x++) sum += src[z * pw + Math.min(pw - 1, Math.max(0, x))]!
    for (let x = 0; x < pw; x++) {
      tmp[z * pw + x] = sum / size
      const add = Math.min(pw - 1, x + k + 1)
      const sub = Math.max(0, x - k)
      sum += src[z * pw + add]! - src[z * pw + sub]!
    }
  }
  // Vertical, writing only the inner region.
  const out = new Float32Array(w * h)
  for (let x = 0; x < w; x++) {
    const px = x + pad
    let sum = 0
    for (let z = -k; z <= k; z++) sum += tmp[Math.min(ph - 1, Math.max(0, z + pad)) * pw + px]!
    for (let z = 0; z < h; z++) {
      out[z * w + x] = sum / size
      const add = Math.min(ph - 1, z + pad + k + 1)
      const sub = Math.max(0, z + pad - k)
      sum += tmp[add * pw + px]! - tmp[sub * pw + px]!
    }
  }
  return out
}

// --- painting --------------------------------------------------------------------------------

export interface PaintOptions extends BrushShape {
  /** Layer index (0..7) or cover channel (0..3). */
  channel: number
  /** Erase (Shift): paint the base layer back / remove cover. */
  invert?: boolean
  /** 0..1: ragged, natural edges instead of a clean circle. */
  noiseEdge?: number
  seed?: number
  /** Paint at most up to this weight (0..1) for subtle mixes. */
  opacity?: number
}

function edgeT(o: PaintOptions, t: number, x: number, z: number): number {
  const amount = clamp01(o.noiseEdge ?? 0)
  return amount <= 0 ? t : raggedT(t, amount, o.radius, x, z, o.seed ?? 11)
}

/**
 * A brush's distance from its center (0..1 at the rim) made ragged by noise
 * in world space: edges wander in and out like a real shore or bank, and the
 * same place gets the same wobble all through a stroke.
 */
export function raggedT(t: number, amount: number, radius: number, x: number, z: number, seed: number): number {
  const n = noiseFor(seed).fbm(x / (radius * 0.25), z / (radius * 0.25), 3)
  return t + n * amount * 0.6 * Math.min(1, t * 2 + 0.25)
}

/** Paints one dab of a layer. */
export function paintDab(data: TerrainData, edit: TerrainEdit | null, dab: Dab, o: PaintOptions): SampleRect | null {
  const rect = data.rectAround(dab.x, dab.z, o.radius * 1.4)
  if (!rect) return null
  edit?.capture('p', rect)
  const { paint, n, count } = data
  const layer = Math.max(0, Math.min(MAX_LAYERS - 1, o.channel))
  const strength = clamp01(o.strength) * clamp01(dab.pressure)
  const cap = Math.round(255 * clamp01(o.opacity ?? 1))
  for (let iz = rect.z0; iz < rect.z1; iz++) {
    const z = data.sampleZ(iz)
    for (let ix = rect.x0; ix < rect.x1; ix++) {
      const x = data.sampleX(ix)
      const t = edgeT(o, Math.hypot(x - dab.x, z - dab.z) / o.radius, x, z)
      const w = falloffWeight(Math.max(0, t), o.falloff) * strength
      if (w <= 0) continue
      const i = iz * n + ix
      if (o.invert) {
        // Erase this layer: its weight moves to the other layers present (or the base layer).
        const cur = paint[layer * count + i]!
        const next = Math.round(cur * (1 - w))
        if (next === cur) continue
        paint[layer * count + i] = next
        if (layer !== 0 && cur === 255) paint[i] = 255 - next
        data.normalizePaint(i, layer)
      } else {
        const cur = paint[layer * count + i]!
        if (cur >= cap) continue
        const next = Math.min(cap, Math.round(cur + (255 - cur) * w + 0.49))
        if (next === cur) continue
        paint[layer * count + i] = next
        data.normalizePaint(i, layer)
      }
    }
  }
  data.touch('p', rect)
  return rect
}

/** Paints (or erases) one dab of ground cover density. */
export function coverDab(data: TerrainData, edit: TerrainEdit | null, dab: Dab, o: PaintOptions & { density?: number }): SampleRect | null {
  const rect = data.rectAround(dab.x, dab.z, o.radius * 1.4)
  if (!rect) return null
  edit?.capture('c', rect)
  const channel = Math.max(0, Math.min(MAX_COVER_TYPES - 1, o.channel))
  const base = channel * data.count
  const strength = clamp01(o.strength) * clamp01(dab.pressure)
  const target = Math.round(255 * clamp01(o.density ?? 1))
  for (let iz = rect.z0; iz < rect.z1; iz++) {
    const z = data.sampleZ(iz)
    for (let ix = rect.x0; ix < rect.x1; ix++) {
      const x = data.sampleX(ix)
      const t = edgeT(o, Math.hypot(x - dab.x, z - dab.z) / o.radius, x, z)
      const w = falloffWeight(Math.max(0, t), o.falloff) * strength
      if (w <= 0) continue
      const i = base + iz * data.n + ix
      const cur = data.cover[i]!
      const goal = o.invert ? 0 : target
      data.cover[i] = Math.round(cur + (goal - cur) * w)
    }
  }
  data.touch('c', rect)
  return rect
}
