/**
 * Making a render read as drawn, on cells (before shading):
 *
 *  - Islands: a few scattered pixels of a small accent (a belt buckle seen
 *    edge-on, a strap at 24 px) are noise, not detail. Connected groups of a
 *    class smaller than `minSize` take the class of what surrounds them,
 *    unless the class is a kept detail (eyes).
 *  - Silhouette: one-pixel spurs and one-pixel notches in the outline
 *    change from frame to frame and read as dirt; spurs are removed and
 *    notches filled (thin parts keep their spurs: a blade tip is meant).
 *  - Form light: box-modelled parts light face by face, so a turning arm
 *    flips between bands like a rendered cube. Artists shade the FORM: a lit
 *    side and a shadow side split by one terminator. Each part's light is
 *    blended with its position across the part along the light direction,
 *    giving larger, simpler clusters that stay put while the part turns.
 */
import type { Cells } from './resolve'

const N4: readonly [number, number][] = [[0, -1], [-1, 0], [1, 0], [0, 1]]

/** Reassigns small connected groups of a class to the surrounding class. Returns pixels changed. */
export function cleanIslands(cells: Cells, minSize: number, keep?: Uint8Array): number {
  if (minSize <= 1) return 0
  const { width: w, height: h } = cells
  const seen = new Uint8Array(w * h)
  let changed = 0
  const stack: number[] = []
  for (let start = 0; start < w * h; start++) {
    const c = cells.cls[start]!
    if (!c || seen[start] || keep?.[c] || cells.thin[start]) continue
    const group: number[] = []
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      group.push(i)
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (!seen[j] && cells.cls[j] === c) {
          seen[j] = 1
          stack.push(j)
        }
      }
    }
    if (group.length >= minSize) continue
    // The most common other class around the group (with its part, light...).
    const votes = new Map<number, { n: number; from: number }>()
    for (const i of group) {
      const x = i % w
      const y = (i - x) / w
      for (const [dx, dy] of N4) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        const o = cells.cls[j]!
        if (!o || o === c) continue
        const v = votes.get(o)
        if (v) v.n++
        else votes.set(o, { n: 1, from: j })
      }
    }
    let best: { n: number; from: number } | null = null
    for (const v of votes.values()) if (!best || v.n > best.n) best = v
    if (!best) continue
    for (const i of group) {
      cells.cls[i] = cells.cls[best.from]!
      cells.part[i] = cells.part[best.from]!
      changed++
    }
  }
  return changed
}

/** Removes one-pixel spurs and fills one-pixel notches of the silhouette. Returns pixels changed. */
export function smoothSilhouette(cells: Cells, keepThin = true): number {
  const { width: w, height: h } = cells
  const covered = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && cells.cls[y * w + x]! > 0
  const remove: number[] = []
  const fill: { i: number; from: number }[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      let n = 0
      let from = -1
      for (const [dx, dy] of N4) {
        if (covered(x + dx, y + dy)) {
          n++
          from = (y + dy) * w + x + dx
        }
      }
      if (cells.cls[i]) {
        // A spur: covered with at most one covered 4-neighbour and no diagonal support.
        if (n <= 1 && !(keepThin && cells.thin[i])) {
          let diag = 0
          for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) if (covered(x + dx, y + dy)) diag++
          if (n + diag <= 1) remove.push(i)
        }
      } else if (n >= 3 && from >= 0) fill.push({ i, from })
    }
  }
  for (const i of remove) {
    cells.cls[i] = 0
    cells.part[i] = 0
    cells.thin[i] = 0
    cells.depth[i] = 0
  }
  for (const { i, from } of fill) {
    cells.cls[i] = cells.cls[from]!
    cells.part[i] = cells.part[from]!
    cells.light[i] = cells.light[from]!
    cells.depth[i] = cells.depth[from]!
    cells.normal[i * 3] = cells.normal[from * 3]!
    cells.normal[i * 3 + 1] = cells.normal[from * 3 + 1]!
    cells.normal[i * 3 + 2] = cells.normal[from * 3 + 2]!
    if (cells.rest) for (let k = 0; k < 3; k++) cells.rest[i * 3 + k] = cells.rest[from * 3 + k]!
  }
  return remove.length + fill.length
}

/**
 * Blends each pixel's light with its position across its part along the
 * light direction (0 on the far side, 1 on the near side): `amount` 0 keeps
 * the rendered light, 1 shades by silhouette position only. `light2d` is the
 * screen direction toward the light (x right, y up).
 */
export function formLight(cells: Cells, light2d: readonly [number, number], amount: number): void {
  if (amount <= 0) return
  const { width: w, height: h } = cells
  const lx = light2d[0]
  const ly = -light2d[1]
  // Extent of every part along the light direction.
  const lo = new Float32Array(256).fill(Infinity)
  const hi = new Float32Array(256).fill(-Infinity)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!cells.cls[i]) continue
      const p = cells.part[i]!
      const t = x * lx + y * ly
      if (t < lo[p]!) lo[p] = t
      if (t > hi[p]!) hi[p] = t
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!cells.cls[i]) continue
      const p = cells.part[i]!
      const span = hi[p]! - lo[p]!
      if (span < 1.5) continue
      const t = (x * lx + y * ly - lo[p]!) / span
      // A soft S so the terminator sits near the middle and both sides stay flat.
      const s = t * t * (3 - 2 * t)
      const f = 0.25 + 0.75 * s
      cells.light[i] = cells.light[i]! * (1 - amount) + f * amount
    }
  }
}
