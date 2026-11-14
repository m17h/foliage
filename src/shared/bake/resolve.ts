/**
 * Mode-per-cell downsample of the off-screen renderer's supersampled
 * buffers into output pixels ("cells"), keyed by COLOR CLASS and part: each
 * output pixel's S x S samples vote, and the winner is the most common
 * (class, part). Nothing is averaged that becomes a color: class and part are
 * categories, light is the median of the winners (banded later), depth the
 * nearest, the normal the winners' renormalized mean.
 *
 * Unlike the renderer's own resolve (keyed by material), classes come from
 * the albedo, so a single-material model with vertex colors (most low-poly
 * models) still separates skin, shirt and hair.
 */

/** The renderer's buffers (structurally `ModelBuffers` from the runtime). */
export interface BakeBuffers {
  width: number
  height: number
  samples: number
  outputWidth: number
  outputHeight: number
  ids: Uint8Array | null
  normalDepth: Float32Array | null
  lightRest: Float32Array | null
  albedo: Uint8Array | null
  materials: readonly string[]
  parts: readonly string[]
}

export interface Cells {
  width: number
  height: number
  /** Color class (1-based), 0 = empty. */
  cls: Uint8Array
  /** Part id (1-based, the renderer's `parts`), 0 = empty. */
  part: Uint8Array
  /** 1 where the winning part is thin (kept however small). */
  thin: Uint8Array
  /** Continuous light 0..1. */
  light: Float32Array
  /** Unit view-space normal per pixel (x right, y up, z toward the viewer). */
  normal: Float32Array
  /** Meters from the camera plane (0 empty). */
  depth: Float32Array
  /** Rest-pose model-space position of the surface (frame-to-frame correspondence). */
  rest: Float32Array | null
}

export function emptyCells(width: number, height: number, withRest = true): Cells {
  const n = width * height
  return {
    width,
    height,
    cls: new Uint8Array(n),
    part: new Uint8Array(n),
    thin: new Uint8Array(n),
    light: new Float32Array(n),
    normal: new Float32Array(n * 3),
    depth: new Float32Array(n),
    rest: withRest ? new Float32Array(n * 3) : null,
  }
}

export interface ResolveCellsOptions {
  /** Class (1-based) of an albedo color. */
  classify(r: number, g: number, b: number): number
  /** Per part id: 1 when thin (any sample is enough to keep the pixel when it wins). */
  thin?: Uint8Array
  /**
   * Per class id: 1 for small, high-contrast details (eyes, buttons, gems)
   * that win their cell with a quarter of its samples instead of half.
   */
  keep?: Uint8Array
  /** Per part id: 1 to ignore the part (drawn as a line afterwards); what is behind it shows instead. */
  exclude?: Uint8Array
}

/** Downsamples buffers into cells (see the file comment). Needs `ids` and `albedo`; other buffers fill what they can. */
export function resolveCells(b: BakeBuffers, options: ResolveCellsOptions): Cells {
  const S = b.samples
  const W = b.width
  const out = emptyCells(b.outputWidth, b.outputHeight, !!b.lightRest)
  const ids = b.ids
  const albedo = b.albedo
  if (!ids || !albedo) return out
  const thinOf = options.thin ?? new Uint8Array(256)
  const keepOf = options.keep ?? new Uint8Array(256)
  const excludeOf = options.exclude
  const need = Math.ceil((S * S) / 2)
  const center = (S - 1) / 2
  const n = S * S
  const keys = new Int32Array(n)
  const index = new Int32Array(n)
  const lights = new Float32Array(n)
  // Class per sample, computed once (classify caches per exact color).
  const sampleCls = new Uint8Array(b.width * b.height)
  for (let i = 0, j = 0; j < sampleCls.length; i += 4, j++) {
    if (ids[i + 3]! < 128) continue
    if (excludeOf && excludeOf[ids[i + 1]!]) continue
    sampleCls[j] = options.classify(albedo[i]!, albedo[i + 1]!, albedo[i + 2]!)
  }
  const nd = b.normalDepth
  const lr = b.lightRest
  for (let oy = 0; oy < out.height; oy++) {
    for (let ox = 0; ox < out.width; ox++) {
      let count = 0
      let anyThin = false
      for (let sy = 0; sy < S; sy++) {
        const row = (oy * S + sy) * W + ox * S
        for (let sx = 0; sx < S; sx++) {
          const i = row + sx
          const c = sampleCls[i]!
          if (!c) continue
          const part = ids[i * 4 + 1]!
          keys[count] = (c << 8) | part
          index[count] = i
          if (thinOf[part] || ids[i * 4 + 2]! & 1) anyThin = true
          count++
        }
      }
      if (count === 0 || (count < need && !anyThin)) continue
      // Winner: most votes; ties -> thin, nearer, closer to the cell center.
      let bestKey = -1
      let bestVotes = 0
      let bestThin = false
      let bestDepth = Infinity
      let bestDist = Infinity
      for (let a = 0; a < count; a++) {
        const key = keys[a]!
        let seen = false
        for (let c = 0; c < a; c++) if (keys[c] === key) { seen = true; break }
        if (seen) continue
        let votes = 0
        let depth = Infinity
        let dist = Infinity
        let thin = false
        for (let c = a; c < count; c++) {
          if (keys[c] !== key) continue
          votes++
          const i = index[c]!
          if (thinOf[key & 255] || ids[i * 4 + 2]! & 1) thin = true
          if (nd) depth = Math.min(depth, nd[i * 4 + 3]!)
          const dx = (i % W) - ox * S - center
          const dy = Math.floor(i / W) - oy * S - center
          dist = Math.min(dist, dx * dx + dy * dy)
        }
        // Thin parts and kept details get extra weight: a blade or an eye covering 4 of 16 samples still wins its cell.
        const boost = (k: number, t: boolean) => (t ? 2.5 : 1) * (keepOf[k >> 8] ? 3.2 : 1)
        const score = votes * boost(key, thin)
        const bestScore = bestKey < 0 ? -1 : bestVotes * boost(bestKey, bestThin)
        const better = score > bestScore || (score === bestScore && (depth !== bestDepth ? depth < bestDepth : dist < bestDist))
        if (better) {
          bestKey = key
          bestVotes = votes
          bestThin = thin
          bestDepth = depth
          bestDist = dist
        }
      }
      if (count < need && !bestThin) continue
      const o = oy * out.width + ox
      out.cls[o] = bestKey >> 8
      out.part[o] = bestKey & 255
      out.thin[o] = bestThin ? 1 : 0
      let pick = -1
      let pickDist = Infinity
      let nx = 0
      let ny = 0
      let nz = 0
      let minDepth = Infinity
      let m = 0
      for (let c = 0; c < count; c++) {
        if (keys[c] !== bestKey) continue
        const i = index[c]!
        const dx = (i % W) - ox * S - center
        const dy = Math.floor(i / W) - oy * S - center
        const dist = dx * dx + dy * dy
        if (dist < pickDist) {
          pickDist = dist
          pick = i
        }
        if (nd) {
          nx += nd[i * 4]!
          ny += nd[i * 4 + 1]!
          nz += nd[i * 4 + 2]!
          minDepth = Math.min(minDepth, nd[i * 4 + 3]!)
        }
        if (lr) lights[m++] = lr[i * 4]!
      }
      if (nd) {
        const len = Math.hypot(nx, ny, nz) || 1
        out.normal[o * 3] = nx / len
        out.normal[o * 3 + 1] = ny / len
        out.normal[o * 3 + 2] = nz / len
        out.depth[o] = minDepth
      } else out.normal[o * 3 + 2] = 1
      if (lr && out.rest) {
        out.light[o] = median(lights, m)
        out.rest[o * 3] = lr[pick * 4 + 1]!
        out.rest[o * 3 + 1] = lr[pick * 4 + 2]!
        out.rest[o * 3 + 2] = lr[pick * 4 + 3]!
      } else out.light[o] = 1
    }
  }
  return out
}

function median(values: Float32Array, n: number): number {
  if (n === 0) return 0
  const v = values.subarray(0, n).sort()
  const m = n >> 1
  return n % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2
}

/**
 * Parts that the downsample loses: covered by many samples but winning few
 * cells (straps, blades, staffs). `samples` and `cells` count, per part id,
 * covered samples and won cells over the analysis renders.
 */
export function detectThinParts(samples: ArrayLike<number>, cells: ArrayLike<number>, S: number, ratio = 0.55): Uint8Array {
  const out = new Uint8Array(256)
  for (let p = 1; p < 256; p++) {
    const s = samples[p] ?? 0
    if (s < S * S * 2) continue
    const expected = s / (S * S)
    if ((cells[p] ?? 0) < expected * ratio) out[p] = 1
  }
  return out
}

/** Part names that are thin by nature (weapons, straps, tails): kept visible however they turn. */
export const THIN_PART_NAMES = /sword|blade|spear|lance|staff|wand|bow|arrow|axe|dagger|knife|katana|pole|stick|whip|rod|antenna|whisker|strap|rope|chain|tail|feather|sabre|saber|scythe|pick/i

/** Per part id: covered samples of a buffer (for `detectThinParts`). */
export function countPartSamples(ids: Uint8Array, into: Float64Array): void {
  for (let i = 0; i < ids.length; i += 4) if (ids[i + 3]! >= 128) into[ids[i + 1]!]!++
}

/** Per part id: cells won. */
export function countPartCells(cells: Cells, into: Float64Array): void {
  for (let i = 0; i < cells.part.length; i++) if (cells.cls[i]) into[cells.part[i]!]!++
}

/** A copy of cells (cached renders are shared; clean-ups work on copies). */
export function cloneCells(c: Cells): Cells {
  return { width: c.width, height: c.height, cls: c.cls.slice(), part: c.part.slice(), thin: c.thin.slice(), light: c.light.slice(), normal: c.normal.slice(), depth: c.depth.slice(), rest: c.rest ? c.rest.slice() : null }
}

/** Short stable fingerprint of a frame's pose (coverage, classes, parts): touch-ups apply while it matches. */
export function poseHash(cells: Cells): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < cells.cls.length; i++) {
    const v = cells.cls[i]! * 257 + cells.part[i]!
    h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (v + i), 0x5bd1e995) >>> 0
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 14)
}
