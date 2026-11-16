/**
 * What a splat contains, in words and numbers, for the AI (`view_splat`) and
 * the "Make this a level" defaults: size, where the floor is, which way is up,
 * a coarse top-down map of heights and a suggested place to stand. Pure.
 */
import type { SplatCloud } from './data'

type V3 = [number, number, number]

export interface SplatFacts {
  count: number
  /** Box of 98% of the splats (floaters ignored), in the object's frame (metres, Y up). */
  bounds: { min: V3; max: V3 }
  size: V3
  /** Height of the main floor in the object's frame; null when none stands out. */
  floor: number | null
  /** Share of splats near the floor height (0..1). */
  floorShare: number
  /** A clear spot on the floor near the middle (object frame), for a player start. */
  standAt: V3 | null
  /** Top-down map rows (north = -Z first): one character per cell, see `legend`. */
  map: string[]
  legend: string
  /** Kinds a person would see, guessed from the shape: "room or hall", "open ground", "object". */
  kind: 'object' | 'room' | 'open ground' | 'place'
}

/** Applies a column-major 4x4 to splat centres (sampled), returning world/object-frame xyz. */
export function sampleCentres(cloud: SplatCloud, m: ArrayLike<number> | null, most = 60000): Float32Array {
  const step = Math.max(1, Math.floor(cloud.count / most))
  const n = Math.ceil(cloud.count / step)
  const out = new Float32Array(n * 3)
  let k = 0
  for (let i = 0; i < cloud.count; i += step, k++) {
    const x = cloud.positions[i * 3]!, y = cloud.positions[i * 3 + 1]!, z = cloud.positions[i * 3 + 2]!
    if (m) {
      out[k * 3] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
      out[k * 3 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
      out[k * 3 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    } else out.set([x, y, z], k * 3)
  }
  return out.subarray(0, k * 3)
}

function quantile(values: Float32Array, q: number): number {
  const v = Float32Array.from(values).sort()
  return v[Math.min(v.length - 1, Math.max(0, Math.round(q * (v.length - 1))))]!
}

/** Facts about a splat, positions taken through `matrix` (the splat's fix; null = as stored). */
export function describeSplat(cloud: SplatCloud, matrix: ArrayLike<number> | null = null, cells = 12): SplatFacts {
  const pts = sampleCentres(cloud, matrix)
  const n = pts.length / 3
  if (!n) return { count: 0, bounds: { min: [0, 0, 0], max: [0, 0, 0] }, size: [0, 0, 0], floor: null, floorShare: 0, standAt: null, map: [], legend: '', kind: 'object' }
  const axis = (a: number) => { const v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = pts[i * 3 + a]!; return v }
  const xs = axis(0), ys = axis(1), zs = axis(2)
  const min: V3 = [quantile(xs, 0.01), quantile(ys, 0.01), quantile(zs, 0.01)]
  const max: V3 = [quantile(xs, 0.99), quantile(ys, 0.99), quantile(zs, 0.99)]
  const size: V3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
  // Floor: the densest thin layer in the lower third of the height.
  const h = Math.max(1e-3, size[1])
  const binSize = Math.max(0.03, h / 80)
  const bins = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    const y = ys[i]!
    if (y < min[1] || y > min[1] + h / 3) continue
    const b = Math.floor((y - min[1]) / binSize)
    bins.set(b, (bins.get(b) ?? 0) + 1)
  }
  let best = -1, bestCount = 0
  for (const [b, c] of bins) if (c > bestCount) { best = b; bestCount = c }
  const share = bestCount / n
  const floor = best >= 0 && share > 0.04 ? Math.round((min[1] + (best + 0.5) * binSize) * 100) / 100 : null
  // Top-down map: per cell the highest splat above the floor and how full it is.
  const cw = size[0] / cells, cd = size[2] / cells
  const top = new Float32Array(cells * cells).fill(-Infinity)
  const near = new Uint32Array(cells * cells)
  const count = new Uint32Array(cells * cells)
  const base = floor ?? min[1]
  for (let i = 0; i < n; i++) {
    const cx = Math.floor((xs[i]! - min[0]) / (cw || 1)), cz = Math.floor((zs[i]! - min[2]) / (cd || 1))
    if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue
    const k = cz * cells + cx
    count[k]!++
    // Waist height obstacles count; a ceiling far above does not block walking.
    const y = ys[i]! - base
    if (y > 0.3 && y < 2) near[k]!++
    if (ys[i]! > top[k]!) top[k] = ys[i]!
  }
  const map: string[] = []
  let standAt: V3 | null = null
  let bestScore = -Infinity
  for (let cz = 0; cz < cells; cz++) {
    let row = ''
    for (let cx = 0; cx < cells; cx++) {
      const k = cz * cells + cx
      if (count[k]! < 3) { row += ' '; continue }
      const blocked = near[k]! / count[k]! > 0.25
      const tall = top[k]! - base
      row += blocked ? (tall > 2.5 ? '#' : '+') : '.'
      if (!blocked && floor !== null) {
        // Clear cells with clear neighbours, near the middle, are the best place to start.
        let clear = 0
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const j = (cz + dz) * cells + cx + dx
          if (cz + dz >= 0 && cz + dz < cells && cx + dx >= 0 && cx + dx < cells && count[j]! >= 3 && near[j]! / count[j]! <= 0.25) clear++
        }
        const dist = Math.hypot(cx + 0.5 - cells / 2, cz + 0.5 - cells / 2) / cells
        const score = clear - dist * 6
        if (score > bestScore) {
          bestScore = score
          standAt = [Math.round((min[0] + (cx + 0.5) * cw) * 100) / 100, floor, Math.round((min[2] + (cz + 0.5) * cd) * 100) / 100]
        }
      }
    }
    map.push(row)
  }
  const wide = Math.max(size[0], size[2])
  const kind: SplatFacts['kind'] = wide < 3 && floor === null ? 'object' : floor !== null && size[1] < wide && quantile(ys, 0.97) - (floor ?? 0) < 6 && share > 0.1 ? (size[1] > 2 ? 'room' : 'open ground') : wide < 3 ? 'object' : 'place'
  const r = (v: number) => Math.round(v * 100) / 100
  return {
    count: cloud.count,
    bounds: { min: min.map(r) as V3, max: max.map(r) as V3 },
    size: size.map(r) as V3,
    floor,
    floorShare: r(share),
    standAt,
    map,
    legend: `top-down, ${cells}x${cells} cells of ${r(cw)} x ${r(cd)} m, first row at z=${r(min[2])} (far, -Z), first column at x=${r(min[0])}: "." open floor, "+" low obstacle, "#" wall or tall thing, " " nothing`,
    kind,
  }
}

/** The facts as a few lines of text. */
export function factsText(f: SplatFacts, name: string): string {
  const lines = [
    `${name}: ${f.count.toLocaleString('en-US')} splats, ${f.size[0]} x ${f.size[1]} x ${f.size[2]} m (width x height x depth), looks like ${f.kind === 'object' ? 'an object' : f.kind === 'room' ? 'a room or hall' : f.kind === 'open ground' ? 'open ground' : 'a place'}.`,
    `Bounds (object frame, Y up): min ${f.bounds.min.join(', ')}, max ${f.bounds.max.join(', ')}.`,
    f.floor !== null ? `Floor at y = ${f.floor} (${Math.round(f.floorShare * 100)}% of splats lie on it).` : 'No clear floor (an object, or not upright: check the pictures and fix "up").',
    f.standAt ? `A clear place to stand: ${f.standAt.join(', ')}.` : '',
    f.map.length ? `Map (${f.legend}):\n${f.map.map((r) => `|${r}|`).join('\n')}` : '',
  ]
  return lines.filter(Boolean).join('\n')
}
