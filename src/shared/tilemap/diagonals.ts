/**
 * Straight diagonals for a tile set drawn for square cells: where an area's edge goes down in steps of one
 * cell, the corner of each step is cut along the diagonal and dressed with the set's own straight edge (its
 * outline, lip, bank or grass), turned along the cut. So a path, a pond or a field painted aslant has a
 * straight side instead of a staircase, with no art of its own needed. Where steps are longer than a cell,
 * their corners are cut half as deep, which rounds them. A lone square corner (a field, a room) stays square.
 *
 * Only the picture: what blocks stays the cell.
 */
import { E, N, NE, NW, S, SE, SW, W, reduceMask } from './art/shapes'

/** The four cuts: which sides are open, which neighbours make it a staircase, and the free diagonal behind it. */
export const DIAGONAL_CUTS = [
  { corner: NE, open: N | E, filled: S | W, steps: NW | SE, behind: SW },
  { corner: NW, open: N | W, filled: S | E, steps: NE | SW, behind: SE },
  { corner: SE, open: S | E, filled: N | W, steps: NE | SW, behind: NW },
  { corner: SW, open: S | W, filled: N | E, steps: NW | SE, behind: NE },
] as const

/** How many different cut pictures a set has. */
export const DIAGONAL_COUNT = DIAGONAL_CUTS.length * 4

/** Which cut a cell with these neighbours takes, or -1: index into DIAGONAL_CUTS times 4, plus 1 when the diagonal behind it is filled, plus 2 when cut half as deep. */
export function diagonalOf(mask: number): number {
  for (let k = 0; k < 4; k++) {
    const c = DIAGONAL_CUTS[k]!
    if (mask & c.open || (mask & c.filled) !== c.filled || !(mask & c.steps)) continue
    return k * 4 + (mask & c.behind ? 1 : 0) + ((mask & c.steps) === c.steps ? 0 : 2)
  }
  return -1
}

type Rgba = readonly [number, number, number, number]
/** A picture's pixel (0..t-1). */
export type TilePixels = (x: number, y: number) => Rgba

/**
 * The picture of one cut (`which` as `diagonalOf` numbers them) for a set of `t` pixel tiles.
 * `tile(mask)`: the set's own picture for a (reduced) mask.
 */
export function diagonalTile(which: number, t: number, tile: (mask: number) => TilePixels): Uint8ClampedArray {
  const cut = DIAGONAL_CUTS[which >> 2]!
  // Everything but the cut corner, as the set draws it.
  const whole = tile(reduceMask(which & 1 ? 255 : 255 & ~cut.behind))
  const full = tile(255)
  const up = (cut.open & N) !== 0
  // The straight edge the cut wears: the upper one for cuts that look up, the lower one for cuts that look down.
  const straight = tile(reduceMask(255 & ~(up ? N : S)))
  const edge = (u: number, v: number): { at: Rgba; plain: Rgba } => {
    const x = ((u % t) + t) % t
    const y = up ? v : t - 1 - v
    return { at: straight(x, y), plain: full(x, y) }
  }
  // How far the set draws its edges in from the cell's side: half of it, so the cut meets the straight parts.
  let inset = 0
  for (let x = 0; x < t; x++) {
    let v = 0
    while (v < t / 2 && edge(x, v).at[3] < 128) v++
    inset += v / t
  }
  // A half cut goes from the middle of one open side to the middle of the other; beside it the sides stay as the set draws them.
  const half = (which & 2) !== 0
  const square = half ? tile(reduceMask(255 & ~(cut.open | (which & 1 ? 0 : cut.behind)))) : whole
  const dressed = Math.ceil(t * 0.45)
  const out = new Uint8ClampedArray(t * t * 4)
  // Pixel art keeps whole pixels; bigger, painted tiles get a smooth line.
  const fine = t > 32 ? 3 : 1
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let sy = 0; sy < fine; sy++) for (let sx = 0; sx < fine; sx++) {
      const px = x + (sx + 0.5) / fine
      const py = y + (sy + 0.5) / fine
      const down = cut.corner === NE || cut.corner === SW
      const across = down ? py - px : px + py - t
      const depth = (cut.corner === SW || cut.corner === SE ? -across : across) / Math.SQRT2 + (half ? (t / 2 - inset) / Math.SQRT2 + inset : inset / 2)
      if (depth < 0) continue
      const side = half ? Math.min(up ? py : t - py, cut.open & E ? t - px : px) : t
      const u = Math.floor(down ? (px + py) / 2 : (px - py + t) / 2)
      const v = Math.floor(depth)
      let c = side < depth ? square(x, y) : whole(x, y)
      if (v < dressed && side >= depth) {
        const { at, plain } = edge(u, v)
        // Where the straight edge shows its plain ground, the ground here goes on undisturbed.
        if (at[0] !== plain[0] || at[1] !== plain[1] || at[2] !== plain[2] || at[3] !== plain[3]) c = at
      }
      r += c[0] * c[3]
      g += c[1] * c[3]
      b += c[2] * c[3]
      a += c[3]
    }
    const i = (y * t + x) * 4
    if (!a) continue
    out[i] = r / a
    out[i + 1] = g / a
    out[i + 2] = b / a
    out[i + 3] = a / (fine * fine)
  }
  return out
}
