/**
 * Ground for particles in 2D scenes (`collide` parts). Two kinds:
 *
 *   - side view: what is solid in the picture's plane, tiles and fixed
 *     objects. Particles land on the surface at or below them, bounce off
 *     walls and ceilings. Asked per column (a thin vertical strip) and cached:
 *     a column is asked once per cache (the host makes a new cache when the
 *     effect moves far or a second passes), so particles never ask physics
 *     per frame, and an effect asks at most `budget` columns per cache.
 *   - top-down (no gravity): there is no "below" on screen, so particles fly
 *     up and fall back to the line they started on (a fake height,
 *     `EffectSim`'s `height` frames), and the effect's depth spreads them over
 *     the ground (the view draws Z as screen height).
 */

import type { EffectDoc } from '@shared/effects/format'

/**
 * What is solid in a 2D scene along the vertical line at `x`, between `yBottom` and `yTop`:
 * pushes [top, bottom] pairs (any order, may overlap) into `out`.
 */
export type SolidSpans = (x: number, yTop: number, yBottom: number, out: number[]) => void

/** The solid ground of a 2D side-view scene around an effect, in world meters (Y up). */
export interface PlaneGround {
  /** Top of the highest solid surface at `x` at or below `y`, or null (nothing under it). */
  floor(x: number, y: number): number | null
  /** Whether (x, y) is inside something solid. */
  solid(x: number, y: number): boolean
}

const EPS = 1e-4
const _spans: number[] = []

/** Sorts [top, bottom] pairs by top (highest first) and merges those that touch. */
export function mergeSpans(raw: readonly number[]): Float32Array {
  const pairs: [number, number][] = []
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const a = raw[i]!, b = raw[i + 1]!
    if (!(a - a === 0) || !(b - b === 0)) continue
    pairs.push(a >= b ? [a, b] : [b, a])
  }
  pairs.sort((p, q) => q[0] - p[0])
  const out: number[] = []
  for (const [top, bottom] of pairs) {
    const last = out.length - 1
    // Overlaps or touches the one above it: one span.
    if (last >= 1 && top >= out[last]! - EPS) out[last] = Math.min(out[last]!, bottom)
    else out.push(top, bottom)
  }
  return new Float32Array(out)
}

/** Ground from solid spans, asked lazily per column and kept. */
export class PlaneGroundCache implements PlaneGround {
  private readonly columns = new Map<number, Float32Array | null>()
  /** Columns asked so far. */
  asked = 0

  constructor(
    private readonly spans: SolidSpans,
    /** The vertical window asked (meters, world). */
    private readonly top: number,
    private readonly bottom: number,
    /** Column width (meters): an art pixel or less. */
    private readonly cell = 1 / 16,
    /** Most columns asked per cache (beyond: no ground there). */
    private readonly budget = 256,
  ) {}

  private column(x: number): Float32Array | null {
    const key = Math.floor(x / this.cell)
    const known = this.columns.get(key)
    if (known !== undefined) return known
    if (this.asked >= this.budget) return null
    this.asked++
    _spans.length = 0
    this.spans((key + 0.5) * this.cell, this.top, this.bottom, _spans)
    const merged = _spans.length ? mergeSpans(_spans) : null
    this.columns.set(key, merged)
    return merged
  }

  floor(x: number, y: number): number | null {
    const c = this.column(x)
    if (!c) return null
    for (let i = 0; i < c.length; i += 2) if (c[i]! <= y + EPS) return c[i]!
    return null
  }

  solid(x: number, y: number): boolean {
    const c = this.column(x)
    if (!c) return false
    for (let i = 0; i < c.length; i += 2) if (y < c[i]! - EPS && y > c[i + 1]! + EPS) return true
    return false
  }
}

/** A flat floor at `y` everywhere (the effect stage's 2D floor line). */
export function flatFloor(y: number): PlaneGround {
  return {
    floor: (_x, at) => (at >= y - EPS ? y : null),
    solid: (_x, at) => at < y - EPS,
  }
}

/**
 * Which 2D ground an effect uses in a scene: `solid` (side view: tiles and fixed objects), `height`
 * (top-down: a fake height) or `none`. Automatic: only effects with a part that hits the ground get one.
 */
export function ground2dMode(doc: Pick<EffectDoc, 'emitters' | 'ground2d'>, topDown: boolean): 'solid' | 'height' | 'none' {
  const mode = doc.ground2d?.mode ?? 'auto'
  if (mode === 'none') return 'none'
  if (mode === 'height') return 'height'
  if (!doc.emitters.some((e) => e.collide && !e.beam && !e.ribbon)) return 'none'
  if (mode === 'solid') return 'solid'
  return topDown ? 'height' : 'solid'
}
