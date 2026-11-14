/**
 * Top-down pictures of a terrain, for the agent (to check its work) and for
 * previews: north up (-Z), east right (+X). Pure pixels; the editor adds the
 * coordinate grid, scale and labels.
 *
 *   height   elevation colors (low green .. brown .. white), hill shading, contour lines
 *   paint    the painted layers' colors with hill shading and water
 *   scatter  paint, dimmed, with every scattered object as a dot (trees dark, rocks light)
 */
import type { RgbaImage } from '../pixel/png'
import type { TerrainDoc } from './format'
import type { TerrainData } from './data'
import { coverChannels } from './rules'

export type MapKind = 'height' | 'paint' | 'scatter'

export interface MapOptions {
  kind: MapKind
  /** Pixels per side (default: the terrain's samples, at most 1024). */
  size?: number
  /** Average color of each layer (hex), in layer order. */
  layerColors?: readonly string[]
  /** Contour line spacing in meters (default: about 12 lines over the height range). */
  contour?: number
  /** Part of the terrain (local meters); default all of it. */
  region?: { minX: number; minZ: number; maxX: number; maxZ: number }
}

function hex(color: string): [number, number, number] {
  const c = color.length === 4 ? color.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : color
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]
}

const RAMP: [number, [number, number, number]][] = [
  [0, [62, 110, 62]],
  [0.25, [118, 150, 78]],
  [0.5, [170, 150, 96]],
  [0.75, [140, 110, 90]],
  [0.9, [200, 196, 190]],
  [1, [250, 250, 252]],
]

function ramp(t: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i++) {
    const [b, cb] = RAMP[i]!
    const [a, ca] = RAMP[i - 1]!
    if (t <= b) {
      const k = (t - a) / (b - a)
      return [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, ca[2] + (cb[2] - ca[2]) * k]
    }
  }
  return RAMP[RAMP.length - 1]![1]
}

/** A nice contour step for a height span (1, 2, 5, 10, 20, 50... meters). */
export function contourStep(span: number): number {
  const raw = Math.max(0.5, span / 12)
  const p = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p
  return 10 * p
}

export function renderTerrainMap(data: TerrainData, doc: TerrainDoc, options: MapOptions): RgbaImage & { metersPerPixel: number; contour: number; range: [number, number] } {
  const region = options.region ?? { minX: -data.half, minZ: -data.half, maxX: data.half, maxZ: data.half }
  const spanX = region.maxX - region.minX
  const spanZ = region.maxZ - region.minZ
  const longest = Math.max(spanX, spanZ)
  const size = Math.max(16, Math.min(2048, Math.round(options.size ?? Math.min(1024, longest / data.cell + 1))))
  const width = Math.max(8, Math.round((size * spanX) / longest))
  const height = Math.max(8, Math.round((size * spanZ) / longest))
  const mpp = longest / size
  const out = new Uint8Array(width * height * 4)
  const [lo, hi] = data.heightBounds()
  const span = Math.max(1e-3, hi - lo)
  const contour = options.contour ?? contourStep(span)
  const colors = (options.layerColors ?? doc.layers.map(() => '#7a8a5a')).map(hex)
  const water = doc.water.enabled ? doc.water.level : null
  const light = [-0.6, 0.65, -0.45]
  const ll = Math.hypot(light[0]!, light[1]!, light[2]!)
  const n3: [number, number, number] = [0, 1, 0]
  const heights = new Float32Array(width * height)
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) heights[py * width + px] = data.heightAt(region.minX + (px + 0.5) * mpp, region.minZ + (py + 0.5) * mpp)
  for (let py = 0; py < height; py++) {
    const z = region.minZ + (py + 0.5) * mpp
    for (let px = 0; px < width; px++) {
      const x = region.minX + (px + 0.5) * mpp
      const h = heights[py * width + px]!
      data.normalAt(x, z, n3)
      const shade = Math.max(0, (n3[0] * light[0]! + n3[1] * light[1]! + n3[2] * light[2]!) / ll)
      const lit = 0.45 + 0.7 * shade
      let r: number
      let g: number
      let b: number
      if (options.kind === 'height') {
        ;[r, g, b] = ramp((h - lo) / span)
      } else {
        const weights = data.paintAt(x, z, colors.length)
        r = g = b = 0
        for (let l = 0; l < colors.length; l++) {
          const w = weights[l]!
          r += colors[l]![0] * w
          g += colors[l]![1] * w
          b += colors[l]![2] * w
        }
        if (options.kind === 'scatter') {
          r *= 0.75
          g *= 0.75
          b *= 0.75
        }
      }
      r *= lit
      g *= lit
      b *= lit
      if (water !== null && h < water) {
        const depth = Math.min(1, (water - h) / Math.max(0.5, doc.water.depth))
        const [wr, wg, wb] = [40 + (12 - 40) * depth, 120 + (50 - 120) * depth, 150 + (90 - 150) * depth]
        r = r * 0.25 + wr * 0.75
        g = g * 0.25 + wg * 0.75
        b = b * 0.25 + wb * 0.75
      }
      // Contour lines: where a contour level falls between this pixel and its right or lower neighbor.
      const right = px + 1 < width ? heights[py * width + px + 1]! : h
      const down = py + 1 < height ? heights[(py + 1) * width + px]! : h
      const band = Math.floor(h / contour)
      if (band !== Math.floor(right / contour) || band !== Math.floor(down / contour)) {
        const major = Math.abs(Math.round(Math.max(h, right, down) / contour)) % 5 === 0
        const k = options.kind === 'height' ? (major ? 0.45 : 0.68) : major ? 0.6 : 0.8
        r *= k
        g *= k
        b *= k
      }
      const o = (py * width + px) * 4
      out[o] = Math.max(0, Math.min(255, r))
      out[o + 1] = Math.max(0, Math.min(255, g))
      out[o + 2] = Math.max(0, Math.min(255, b))
      out[o + 3] = 255
    }
  }
  if (options.kind === 'scatter') {
    const types = new Map(doc.scatter.map((t) => [t.id, t]))
    const dot = (x: number, z: number, radius: number, color: [number, number, number]) => {
      const cx = (x - region.minX) / mpp
      const cy = (z - region.minZ) / mpp
      const rr = Math.max(0.7, radius / mpp)
      for (let py = Math.floor(cy - rr); py <= Math.ceil(cy + rr); py++) {
        for (let px = Math.floor(cx - rr); px <= Math.ceil(cx + rr); px++) {
          if (px < 0 || py < 0 || px >= width || py >= height) continue
          if ((px + 0.5 - cx) ** 2 + (py + 0.5 - cy) ** 2 > rr * rr) continue
          const o = (py * width + px) * 4
          out[o] = color[0]
          out[o + 1] = color[1]
          out[o + 2] = color[2]
        }
      }
    }
    // Cover as a soft tint.
    const covers = coverChannels(doc)
    if (covers.size) {
      for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
          let d = 0
          for (const c of covers.values()) d = Math.max(d, data.coverAt(region.minX + (px + 0.5) * mpp, region.minZ + (py + 0.5) * mpp, c))
          if (d <= 0) continue
          const o = (py * width + px) * 4
          out[o] = out[o]! * (1 - d * 0.35) + 150 * d * 0.35
          out[o + 1] = out[o + 1]! * (1 - d * 0.35) + 210 * d * 0.35
          out[o + 2] = out[o + 2]! * (1 - d * 0.35) + 90 * d * 0.35
        }
      }
    }
    for (const o of data.allObjects()) {
      if (o.x < region.minX || o.x > region.maxX || o.z < region.minZ || o.z > region.maxZ) continue
      const source = types.get(o.type)?.source ?? ''
      const tree = /pine|fir|oak|birch/.test(source)
      const rock = /rock|boulder|stump/.test(source)
      dot(o.x, o.z, (tree ? 1.6 : rock ? 0.9 : 0.6) * o.scale, tree ? [24, 70, 34] : rock ? [205, 200, 190] : [70, 120, 50])
    }
  }
  return { width, height, data: out, metersPerPixel: mpp, contour, range: [lo, hi] }
}
