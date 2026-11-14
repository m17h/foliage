/**
 * Tileable noise for clouds and built-in material textures. Pure and
 * deterministic (same seed, same pixels), so editor, game and tests agree.
 */

/** Small fast PRNG (mulberry32). */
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

/** Periodic lattice of random values, `period` cells per side. */
function lattice(period: number, seed: number): Float32Array {
  const next = rng(seed)
  const out = new Float32Array(period * period)
  for (let i = 0; i < out.length; i++) out[i] = next()
  return out
}

const fade = (t: number) => t * t * (3 - 2 * t)

/** Value noise at (x, y) in cell units over a periodic lattice. */
function valueAt(grid: Float32Array, period: number, x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = fade(x - xi)
  const fy = fade(y - yi)
  const x0 = ((xi % period) + period) % period
  const y0 = ((yi % period) + period) % period
  const x1 = (x0 + 1) % period
  const y1 = (y0 + 1) % period
  const a = grid[y0 * period + x0]!
  const b = grid[y0 * period + x1]!
  const c = grid[y1 * period + x0]!
  const d = grid[y1 * period + x1]!
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

/**
 * Tileable fractal noise, `size` x `size`, values 0..1 (mean about 0.5).
 * `cells` lattice cells across at the first octave; each octave doubles it.
 */
export function fbmTile(size: number, options: { cells?: number; octaves?: number; seed?: number; gain?: number } = {}): Float32Array {
  const cells = options.cells ?? 4
  const octaves = options.octaves ?? 5
  const gain = options.gain ?? 0.5
  const seed = options.seed ?? 1
  const grids: { grid: Float32Array; period: number; amp: number }[] = []
  let amp = 1
  let total = 0
  for (let o = 0; o < octaves; o++) {
    const period = cells << o
    grids.push({ grid: lattice(period, seed * 131 + o * 7919), period, amp })
    total += amp
    amp *= gain
  }
  const out = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0
      for (const g of grids) v += valueAt(g.grid, g.period, (x / size) * g.period, (y / size) * g.period) * g.amp
      out[y * size + x] = v / total
    }
  }
  return out
}

/** Tileable cellular (Worley) distance, values 0..1: cracks, cells, pebbles. */
export function worleyTile(size: number, options: { cells?: number; seed?: number } = {}): Float32Array {
  const cells = options.cells ?? 8
  const next = rng(options.seed ?? 3)
  const points = new Float32Array(cells * cells * 2)
  for (let i = 0; i < points.length; i++) points[i] = next()
  const out = new Float32Array(size * size)
  const scale = cells / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x * scale
      const py = y * scale
      const cx = Math.floor(px)
      const cy = Math.floor(py)
      let best = 9
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox
          const gy = cy + oy
          const wx = ((gx % cells) + cells) % cells
          const wy = ((gy % cells) + cells) % cells
          const i = (wy * cells + wx) * 2
          const dx = gx + points[i]! - px
          const dy = gy + points[i + 1]! - py
          best = Math.min(best, dx * dx + dy * dy)
        }
      }
      out[y * size + x] = Math.min(1, Math.sqrt(best))
    }
  }
  return out
}
