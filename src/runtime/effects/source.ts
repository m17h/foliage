/**
 * The object's own picture as an effect's source (`shape: "picture"`): its
 * frame cut into cells (one art pixel, or a small block), each with where it
 * is and its color, in the order the sprite dissolves (shared/sprite-dissolve.ts)
 * so a crumble sends pixels off exactly as they vanish from the sprite.
 *
 * Pure (no three.js, no DOM): the pixels come from a reader
 * (./sprite-source.ts reads a sprite's frame; the effect stage draws a test
 * creature), so it is unit tested and the simulation stays DOM-free.
 */
import { dissolveGrain, dissolveThreshold, type DissolvePattern } from '@shared/sprite-dissolve'

/** A picture an effect breaks into particles. */
export interface PictureSource {
  /** Cells in the order they break off: x, y in the picture's quad (-0.5..0.5 each way, Y up), packed sRGB color + 1. */
  readonly cells: Float32Array
  readonly count: number
  /** One cell's size as a share of the quad's width and height. */
  readonly cellW: number
  readonly cellH: number
  /** Art pixels per cell side. */
  readonly chunk: number
  /** The picture's quad in the world now (column-major; its X and Y axes span the picture), or null when it is gone. */
  matrix(): ArrayLike<number> | null
  /** Cells sent off since the play started. */
  emitted: number
  /** Called with the share sent off (0..1) whenever cells go: a sprite's dissolve follows it (`entity.breakApart`). */
  onProgress: ((share: number) => void) | null
  /** Sent off in order only once (breakApart); otherwise it starts over when every cell went (a crumbling loop). */
  once: boolean
}

/** Reads the frame's pixel at (x, y) as shown (from its bottom-left): r, g, b, a 0..255 into `out`. */
export type PixelReader = (x: number, y: number, out: Uint8ClampedArray | number[]) => void

export interface CellOptions {
  width: number
  height: number
  /** Art pixels per cell side (omitted: 1 for pixel art, painted art's dissolve grain). */
  chunk?: number
  /** Most cells (the part's `max`): bigger blocks when the picture has more. */
  max?: number
  pattern?: DissolvePattern
  /** Painted art (smooth filtering): blobs instead of single pixels. */
  smooth?: boolean
}

/** The chunk a picture is cut in: as asked, else its grain, and big enough to stay within `max` cells. */
export function pictureChunk(width: number, height: number, options: { chunk?: number; max?: number; smooth?: boolean } = {}): number {
  let chunk = Math.max(1, Math.round(options.chunk ?? dissolveGrain(width, height, !!options.smooth)))
  const max = Math.max(1, options.max ?? Infinity)
  while (Math.ceil(width / chunk) * Math.ceil(height / chunk) > max && chunk < 64) chunk++
  return chunk
}

const _px = [0, 0, 0, 0]

/**
 * The cells of a picture with something drawn in them, in dissolve order. Each cell takes the color most of
 * its drawn pixels have (pixel art keeps its palette; a block never turns into a muddy average).
 */
export function pictureCells(read: PixelReader, options: CellOptions): { cells: Float32Array; count: number; chunk: number } {
  const { width, height } = options
  const chunk = pictureChunk(width, height, options)
  const cols = Math.ceil(width / chunk)
  const rows = Math.ceil(height / chunk)
  const grain = dissolveGrain(width, height, !!options.smooth)
  const found: { t: number; x: number; y: number; color: number }[] = []
  const counts = new Map<number, number>()
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      counts.clear()
      let best = -1
      let bestCount = 0
      let sumX = 0
      let sumY = 0
      let n = 0
      for (let y = cy * chunk; y < Math.min(height, (cy + 1) * chunk); y++) {
        for (let x = cx * chunk; x < Math.min(width, (cx + 1) * chunk); x++) {
          read(x, y, _px)
          if (_px[3]! < 128) continue
          const color = (_px[0]! << 16) | (_px[1]! << 8) | _px[2]!
          const c = (counts.get(color) ?? 0) + 1
          counts.set(color, c)
          if (c > bestCount) {
            bestCount = c
            best = color
          }
          sumX += x
          sumY += y
          n++
        }
      }
      // A block needs a good part of it drawn (a lone corner pixel of a block is not a block).
      if (best < 0 || n * 4 < chunk * chunk) continue
      const mx = Math.round(sumX / n)
      const my = Math.round(sumY / n)
      found.push({ t: dissolveThreshold(options.pattern ?? 'noise', mx, my, width, height, grain), x: cx, y: cy, color: best })
    }
  }
  found.sort((a, b) => a.t - b.t)
  const cells = new Float32Array(found.length * 3)
  found.forEach((f, i) => {
    // Middle of the cell in the quad (cells at the far edge may be cut by the frame's size).
    const x0 = f.x * chunk
    const y0 = f.y * chunk
    const x1 = Math.min(width, x0 + chunk)
    const y1 = Math.min(height, y0 + chunk)
    cells[i * 3] = (x0 + x1) / 2 / width - 0.5
    cells[i * 3 + 1] = (y0 + y1) / 2 / height - 0.5
    cells[i * 3 + 2] = f.color + 1
  })
  return { cells, count: found.length, chunk }
}

/** A source from cut cells, at a matrix that may follow its object. */
export function makePictureSource(cut: { cells: Float32Array; count: number; chunk: number }, width: number, height: number, matrix: () => ArrayLike<number> | null, once = false): PictureSource {
  return {
    cells: cut.cells,
    count: cut.count,
    chunk: cut.chunk,
    cellW: cut.chunk / Math.max(1, width),
    cellH: cut.chunk / Math.max(1, height),
    matrix,
    emitted: 0,
    onProgress: null,
    once,
  }
}

/** sRGB 0..255 -> linear, for colors read from pictures. */
const LINEAR = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** A cell's packed color (+1; 0 none) as linear r, g, b into `out`; false when it has none. */
export function unpackCellColor(packed: number, out: Float32Array | number[]): boolean {
  if (!(packed >= 1)) return false
  const c = (packed - 1) | 0
  out[0] = LINEAR[(c >> 16) & 255]!
  out[1] = LINEAR[(c >> 8) & 255]!
  out[2] = LINEAR[c & 255]!
  return true
}
