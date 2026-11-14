/**
 * CPU side of the off-screen renderer (pure, unit tested): turns the
 * supersampled buffers of `ModelBaker.render` into output-size frames.
 *
 * `mode` (the default, for pixel art): per output pixel, the S x S block of
 * samples votes. The pixel is covered when at least half the samples are
 * (ceil(S²/2); parts flagged THIN need only one). The winner is the most
 * common (material, part) among covered samples; ties go to thin parts,
 * then the nearer sample, then the one nearest the cell center. Colors are
 * never averaged: albedo and lit take the winning sample nearest the cell
 * center, light takes the median of the winners, depth their minimum, and
 * the normal is the winners' mean, renormalized.
 *
 * `average` (thumbnails, previews): plain box filter with coverage alpha.
 */
import type { ModelBuffers } from './bake'

/** Part flag bit: thin features (straps, blades) win cells they barely touch. */
export const PART_FLAG_THIN = 1

export interface ResolvedFrame {
  width: number
  height: number
  /** 1 where covered. */
  coverage: Uint8Array
  /** Winning material and part ids (0 = empty), and flags. */
  material: Uint8Array
  part: Uint8Array
  flags: Uint8Array
  /** sRGB RGBA, alpha 255 where covered (when the passes were rendered). */
  albedo: Uint8Array | null
  lit: Uint8Array | null
  /** Normal map, RGB = n * 0.5 + 0.5 in view space (OpenGL style, green = up), alpha = coverage. */
  normal: Uint8Array | null
  /** Unit view-space normals (x, y, z) per pixel. */
  normals: Float32Array | null
  /** Meters from the camera plane (0 where empty). */
  depth: Float32Array | null
  /** Continuous light 0..1 (median of the winning samples). */
  light: Float32Array | null
  /** Rest-pose model-space position of the winning surface (x, y, z per pixel). */
  rest: Float32Array | null
}

export interface ResolveOptions {
  mode?: 'mode' | 'average'
}

export function resolveModelBuffers(buffers: ModelBuffers, options: ResolveOptions = {}): ResolvedFrame {
  return options.mode === 'average' ? resolveAverage(buffers) : resolveMode(buffers)
}

function emptyFrame(buffers: ModelBuffers): ResolvedFrame {
  const n = buffers.outputWidth * buffers.outputHeight
  return {
    width: buffers.outputWidth,
    height: buffers.outputHeight,
    coverage: new Uint8Array(n),
    material: new Uint8Array(n),
    part: new Uint8Array(n),
    flags: new Uint8Array(n),
    albedo: buffers.albedo ? new Uint8Array(n * 4) : null,
    lit: buffers.lit ? new Uint8Array(n * 4) : null,
    normal: buffers.normalDepth ? new Uint8Array(n * 4) : null,
    normals: buffers.normalDepth ? new Float32Array(n * 3) : null,
    depth: buffers.normalDepth ? new Float32Array(n) : null,
    light: buffers.lightRest ? new Float32Array(n) : null,
    rest: buffers.lightRest ? new Float32Array(n * 3) : null,
  }
}

/** Whether a sample is covered: by the ids pass, else by albedo / lit alpha. */
function coveredAt(buffers: ModelBuffers, i: number): boolean {
  if (buffers.ids) return buffers.ids[i * 4 + 3]! > 127
  if (buffers.albedo) return buffers.albedo[i * 4 + 3]! > 127
  if (buffers.lit) return buffers.lit[i * 4 + 3]! > 127
  return false
}

function resolveMode(buffers: ModelBuffers): ResolvedFrame {
  const out = emptyFrame(buffers)
  const S = buffers.samples
  const W = buffers.width
  const need = Math.ceil((S * S) / 2)
  const center = (S - 1) / 2
  const keys = new Int32Array(S * S)
  const indices = new Int32Array(S * S)
  const lights: number[] = []
  for (let oy = 0; oy < out.height; oy++) {
    for (let ox = 0; ox < out.width; ox++) {
      // Gather covered samples of the cell.
      let count = 0
      let thin = false
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const i = (oy * S + sy) * W + ox * S + sx
          if (!coveredAt(buffers, i)) continue
          const ids = buffers.ids
          keys[count] = ids ? ids[i * 4]! * 256 + ids[i * 4 + 1]! : 0
          indices[count] = i
          if (ids && ids[i * 4 + 2]! & PART_FLAG_THIN) thin = true
          count++
        }
      }
      if (count === 0 || (count < need && !thin)) continue
      // Winner: most common key; ties -> thin, nearer, closer to the center.
      let bestKey = -1
      let bestVotes = 0
      let bestThin = false
      let bestDepth = Infinity
      let bestDist = Infinity
      for (let a = 0; a < count; a++) {
        const key = keys[a]!
        let seenBefore = false
        for (let b = 0; b < a; b++) if (keys[b] === key) seenBefore = true
        if (seenBefore) continue
        let votes = 0
        let depth = Infinity
        let dist = Infinity
        let isThin = false
        for (let b = 0; b < count; b++) {
          if (keys[b] !== key) continue
          votes++
          const i = indices[b]!
          if (buffers.ids && buffers.ids[i * 4 + 2]! & PART_FLAG_THIN) isThin = true
          if (buffers.normalDepth) depth = Math.min(depth, buffers.normalDepth[i * 4 + 3]!)
          const sx = (i % W) - ox * S
          const sy = Math.floor(i / W) - oy * S
          dist = Math.min(dist, (sx - center) ** 2 + (sy - center) ** 2)
        }
        const better =
          votes > bestVotes ||
          (votes === bestVotes &&
            (isThin !== bestThin ? isThin : depth !== bestDepth ? depth < bestDepth : dist < bestDist))
        if (better) {
          bestKey = key
          bestVotes = votes
          bestThin = isThin
          bestDepth = depth
          bestDist = dist
        }
      }
      // A thin part decides an otherwise uncovered cell only if it is the winner.
      if (count < need && !bestThin) continue
      const o = oy * out.width + ox
      out.coverage[o] = 1
      out.material[o] = bestKey >> 8
      out.part[o] = bestKey & 255
      // The winning sample nearest the center gives colors.
      let pick = -1
      let pickDist = Infinity
      let nx = 0
      let ny = 0
      let nz = 0
      let minDepth = Infinity
      lights.length = 0
      for (let b = 0; b < count; b++) {
        if (keys[b] !== bestKey) continue
        const i = indices[b]!
        const sx = (i % W) - ox * S
        const sy = Math.floor(i / W) - oy * S
        const dist = (sx - center) ** 2 + (sy - center) ** 2
        if (dist < pickDist) {
          pickDist = dist
          pick = i
        }
        if (buffers.normalDepth) {
          nx += buffers.normalDepth[i * 4]!
          ny += buffers.normalDepth[i * 4 + 1]!
          nz += buffers.normalDepth[i * 4 + 2]!
          minDepth = Math.min(minDepth, buffers.normalDepth[i * 4 + 3]!)
        }
        if (buffers.lightRest) lights.push(buffers.lightRest[i * 4]!)
      }
      if (buffers.ids) out.flags[o] = buffers.ids[pick * 4 + 2]!
      if (out.albedo && buffers.albedo) copyColor(buffers.albedo, pick, out.albedo, o)
      if (out.lit && buffers.lit) copyColor(buffers.lit, pick, out.lit, o)
      if (out.normals && out.normal && out.depth && buffers.normalDepth) {
        const len = Math.hypot(nx, ny, nz) || 1
        nx /= len
        ny /= len
        nz /= len
        out.normals[o * 3] = nx
        out.normals[o * 3 + 1] = ny
        out.normals[o * 3 + 2] = nz
        out.normal[o * 4] = Math.round((nx * 0.5 + 0.5) * 255)
        out.normal[o * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255)
        out.normal[o * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255)
        out.normal[o * 4 + 3] = 255
        out.depth[o] = minDepth
      }
      if (out.light && out.rest && buffers.lightRest) {
        lights.sort((a, b) => a - b)
        const m = lights.length >> 1
        out.light[o] = lights.length % 2 ? lights[m]! : (lights[m - 1]! + lights[m]!) / 2
        out.rest[o * 3] = buffers.lightRest[pick * 4 + 1]!
        out.rest[o * 3 + 1] = buffers.lightRest[pick * 4 + 2]!
        out.rest[o * 3 + 2] = buffers.lightRest[pick * 4 + 3]!
      }
    }
  }
  return out
}

function copyColor(src: Uint8Array, i: number, dst: Uint8Array, o: number): void {
  dst[o * 4] = src[i * 4]!
  dst[o * 4 + 1] = src[i * 4 + 1]!
  dst[o * 4 + 2] = src[i * 4 + 2]!
  dst[o * 4 + 3] = 255
}

/** Box filter: premultiplied color averages, alpha = coverage fraction. */
function resolveAverage(buffers: ModelBuffers): ResolvedFrame {
  const out = emptyFrame(buffers)
  const S = buffers.samples
  const W = buffers.width
  const n = S * S
  const average = (src: Uint8Array, dst: Uint8Array, o: number, ox: number, oy: number) => {
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let sy = 0; sy < S; sy++) {
      for (let sx = 0; sx < S; sx++) {
        const i = ((oy * S + sy) * W + ox * S + sx) * 4
        const alpha = src[i + 3]! / 255
        r += src[i]! * alpha
        g += src[i + 1]! * alpha
        b += src[i + 2]! * alpha
        a += alpha
      }
    }
    if (a > 0) {
      dst[o * 4] = Math.round(r / a)
      dst[o * 4 + 1] = Math.round(g / a)
      dst[o * 4 + 2] = Math.round(b / a)
    }
    dst[o * 4 + 3] = Math.round((a / n) * 255)
    return a / n
  }
  for (let oy = 0; oy < out.height; oy++) {
    for (let ox = 0; ox < out.width; ox++) {
      const o = oy * out.width + ox
      let cover = 0
      if (out.lit && buffers.lit) cover = average(buffers.lit, out.lit, o, ox, oy)
      if (out.albedo && buffers.albedo) cover = Math.max(cover, average(buffers.albedo, out.albedo, o, ox, oy))
      out.coverage[o] = cover >= 0.5 ? 1 : 0
    }
  }
  return out
}

// --- images ------------------------------------------------------------------------------------

/** An RGBA image (rows top to bottom). */
export interface RgbaImage {
  width: number
  height: number
  data: Uint8Array
}

/**
 * Visualizations of resolved buffers as RGBA images, for contact sheets:
 * depth (near = bright), ids (a distinct color per part), light (gray).
 */
export function visualize(frame: ResolvedFrame, what: 'depth' | 'parts' | 'materials' | 'light'): RgbaImage {
  const n = frame.width * frame.height
  const data = new Uint8Array(n * 4)
  let near = Infinity
  let far = -Infinity
  if (what === 'depth' && frame.depth) {
    for (let i = 0; i < n; i++) {
      if (!frame.coverage[i]) continue
      near = Math.min(near, frame.depth[i]!)
      far = Math.max(far, frame.depth[i]!)
    }
  }
  for (let i = 0; i < n; i++) {
    if (!frame.coverage[i]) continue
    let r = 0
    let g = 0
    let b = 0
    if (what === 'depth' && frame.depth) {
      const t = far > near ? (frame.depth[i]! - near) / (far - near) : 0
      r = g = b = Math.round(255 - t * 200)
    } else if (what === 'light' && frame.light) {
      r = g = b = Math.round(frame.light[i]! * 255)
    } else {
      ;[r, g, b] = idColor(what === 'parts' ? frame.part[i]! : frame.material[i]!)
    }
    data.set([r, g, b, 255], i * 4)
  }
  return { width: frame.width, height: frame.height, data }
}

/** A stable, distinct color for an id (golden-angle hues). */
export function idColor(id: number): [number, number, number] {
  if (id === 0) return [0, 0, 0]
  const h = (id * 137.508) % 360
  const s = 0.65
  const l = 0.55 + ((id * 7) % 3) * 0.08
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/**
 * Lays images out in a grid (rows of columns), each cell scaled by a whole
 * `zoom` with nearest-neighbor pixels, `gap` pixels apart, on `background`
 * (RGBA; a checkerboard when null).
 */
export function contactSheet(rows: readonly (readonly (RgbaImage | null)[])[], options: { zoom?: number; gap?: number; background?: [number, number, number, number] | null } = {}): RgbaImage {
  const zoom = Math.max(1, Math.round(options.zoom ?? 1))
  const gap = options.gap ?? 4
  const cellW = Math.max(1, ...rows.flat().map((img) => img?.width ?? 0)) * zoom
  const cellH = Math.max(1, ...rows.flat().map((img) => img?.height ?? 0)) * zoom
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const width = cols * cellW + (cols + 1) * gap
  const height = rows.length * cellH + (rows.length + 1) * gap
  const data = new Uint8Array(width * height * 4)
  const bg = options.background === undefined ? [24, 26, 31, 255] : options.background
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (bg) data.set(bg, i)
      else {
        const v = ((x >> 3) + (y >> 3)) % 2 ? 58 : 44
        data.set([v, v, v + 4, 255], i)
      }
    }
  }
  rows.forEach((row, r) => {
    row.forEach((img, c) => {
      if (!img) return
      const x0 = gap + c * (cellW + gap) + Math.floor((cellW - img.width * zoom) / 2)
      const y0 = gap + r * (cellH + gap) + Math.floor((cellH - img.height * zoom) / 2)
      for (let y = 0; y < img.height * zoom; y++) {
        for (let x = 0; x < img.width * zoom; x++) {
          const s = ((Math.floor(y / zoom) * img.width + Math.floor(x / zoom)) * 4)
          const a = img.data[s + 3]! / 255
          if (a === 0) continue
          const d = ((y0 + y) * width + x0 + x) * 4
          for (let k = 0; k < 3; k++) data[d + k] = Math.round(img.data[s + k]! * a + data[d + k]! * (1 - a))
          data[d + 3] = 255
        }
      }
    })
  })
  return { width, height, data }
}

/** FNV-1a hash of bytes (determinism checks). */
export function hashBytes(bytes: Uint8Array | Float32Array): string {
  const view = bytes instanceof Float32Array ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes
  let h = 0x811c9dc5
  for (let i = 0; i < view.length; i++) {
    h ^= view[i]!
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
