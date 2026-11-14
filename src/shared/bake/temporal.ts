/**
 * Temporal stability across the frames of one animation and direction: the
 * part Dead Cells never solved. Two tools on finished frames:
 *
 *  - A-B-A repair: a pixel that is A, then B for one frame, then A again,
 *    in a change of at most `maxSize` connected pixels, is a flicker (a band
 *    or an edge pixel popping), not motion: it keeps A. Real motion changes
 *    larger connected areas and is left alone. Loops wrap around.
 *  - Boil: the share of pixels that change color while the surface under
 *    them barely moved (same part, nearly the same rest-pose point). It is
 *    reported, not fixed: high boil means a shading setting is too fine.
 */
import type { Cells } from './resolve'
import type { ShadedFrame } from './shade'
import { countFlicker, flickerAt } from '../pixel/flicker'

export { abaPixels, countFlicker, flickerAt, type FlickerFrame } from '../pixel/flicker'

export interface FlickerReport {
  /** A-B-A pixels found before repair. */
  found: number
  /** Pixels restored. */
  repaired: number
}

/**
 * Repairs A-B-A flicker in place (see the file comment). Frames must share
 * one size. A flicker pixel takes every channel of its frame-before value.
 * Thin parts (blades, straps) are left alone: they move fast and are meant
 * to change. Iterates until nothing changes (at most `passes`).
 */
export function repairFlicker(frames: ShadedFrame[], loop: boolean, options: { maxSize?: number; passes?: number; thin?: Uint8Array } = {}): FlickerReport {
  const n = frames.length
  const report: FlickerReport = { found: countFlicker(frames, loop, frames[0]?.width, options), repaired: 0 }
  if (n < 3) return report
  for (let pass = 0; pass < (options.passes ?? 3); pass++) {
    let changed = 0
    for (let t = loop ? 0 : 1; t < (loop ? n : n - 1); t++) {
      const prev = frames[(t - 1 + n) % n]!
      const cur = frames[t]!
      const next = frames[(t + 1) % n]!
      for (const component of flickerAt(prev, cur, next, cur.width, options.maxSize, options.thin)) {
        for (const i of component) {
          copyPixel(prev, cur, i)
          changed++
        }
      }
    }
    report.repaired += changed
    if (!changed) break
  }
  return report
}

function copyPixel(from: ShadedFrame, to: ShadedFrame, i: number): void {
  to.pixels[i] = from.pixels[i]!
  to.kind[i] = from.kind[i]!
  to.band[i] = from.band[i]!
  to.cls[i] = from.cls[i]!
  to.part[i] = from.part[i]!
  for (let k = 0; k < 4; k++) to.normal[i * 4 + k] = from.normal[i * 4 + k]!
}

/**
 * Boil between two consecutive frames: changed fill pixels where the part is
 * the same, the surface point moved less than `epsilon` (meters, rest
 * pose) and the surface did not turn (normal within ~10°): the tone changed
 * although nothing about the surface did. As a share of covered pixels.
 */
export function boilBetween(a: { frame: ShadedFrame; cells: Cells }, b: { frame: ShadedFrame; cells: Cells }, epsilon: number): number {
  const ra = a.cells.rest
  const rb = b.cells.rest
  let covered = 0
  let boiled = 0
  const e2 = epsilon * epsilon
  for (let i = 0; i < b.frame.pixels.length; i++) {
    if (!b.cells.cls[i]) continue
    covered++
    if (!a.cells.cls[i] || a.cells.part[i] !== b.cells.part[i] || a.frame.pixels[i] === b.frame.pixels[i]) continue
    if (ra && rb) {
      const d = (ra[i * 3]! - rb[i * 3]!) ** 2 + (ra[i * 3 + 1]! - rb[i * 3 + 1]!) ** 2 + (ra[i * 3 + 2]! - rb[i * 3 + 2]!) ** 2
      if (d > e2) continue
    }
    const na = a.cells.normal
    const nb = b.cells.normal
    if (na[i * 3]! * nb[i * 3]! + na[i * 3 + 1]! * nb[i * 3 + 1]! + na[i * 3 + 2]! * nb[i * 3 + 2]! < 0.985) continue
    boiled++
  }
  return covered ? boiled / covered : 0
}
