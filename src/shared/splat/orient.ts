/**
 * Which way is up in a splat file. Tools disagree (COLMAP-based trainers
 * and World Labs' Marble write y down, Niantic writes y up, some write z up)
 * and most files do not say, so it is guessed from the splats themselves:
 *
 * 1. The vertical axis: what the file says (a Brush "Vertical axis: y"
 *    comment, glTF's y up), else the axis most flat splats face along
 *    (ground, floors and table tops are flat splats lying across it), with a
 *    mild preference for y and z.
 * 2. Its sign, from two cues: light comes from above (the sky, ceiling lights
 *    and lit tops are brighter than floors and undersides), and things rest
 *    on the ground (most of a scene's splats sit in the lower part of its
 *    height; huge far splats, the captured sky, are left out of that count).
 *    Brightness decides when it is clear; else density; when neither is
 *    clear, the format's usual convention.
 *
 * Pure and fast (samples at most 60 000 splats). The guess only sets the
 * component's `fix.up` when a file is placed; the inspector's
 * "Stands the wrong way up?" changes it.
 */
import type { SplatCloud } from './data'
import type { SplatUpAxis } from './component'

export interface UpGuess {
  up: SplatUpAxis
  /** 0..1: how sure the sign is (below 0.3 the format's convention decided). */
  confidence: number
  /** Why, in plain words (shown to the AI and in tests). */
  reason: string
}

type Axis = 0 | 1 | 2
const NAMES = ['x', 'y', 'z'] as const

/** The local axis (0,1,2) a unit quaternion's smallest-scale axis points along, as a world direction. */
function thinAxis(q: ArrayLike<number>, i: number, s: ArrayLike<number>): [number, number, number] | null {
  const sx = s[i * 3]!, sy = s[i * 3 + 1]!, sz = s[i * 3 + 2]!
  const min = Math.min(sx, sy, sz), mid = sx + sy + sz - min - Math.max(sx, sy, sz)
  if (!(min < mid * 0.35)) return null
  const a = sx === min ? 0 : sy === min ? 1 : 2
  const x = q[i * 4]!, y = q[i * 4 + 1]!, z = q[i * 4 + 2]!, w = q[i * 4 + 3]!
  if (a === 0) return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)]
  if (a === 1) return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)]
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]
}

/**
 * Guesses the up axis. `hint` is what the reader learnt from the file:
 * an axis with a sign ('y' up, '-y' down), an axis without one ('y?': the
 * vertical axis is y, sign unknown), or 'unknown'. `fallback` is the sign
 * convention of the format when the data cannot tell.
 */
export function guessUp(cloud: SplatCloud, hint: string | undefined, fallback: SplatUpAxis = '-y'): UpGuess {
  const n = cloud.count
  if (n < 32) return { up: hint === 'y' || hint === '-y' || hint === 'z' ? (hint as SplatUpAxis) : fallback, confidence: 0, reason: 'Too few splats to tell; the file format decided.' }
  const step = Math.max(1, Math.floor(n / 60000))
  const p = cloud.positions

  // 1. Vertical axis.
  let axis: Axis
  let why: string
  const hinted = hint?.replace(/[-?]/g, '')
  if (hinted === 'x' || hinted === 'y' || hinted === 'z') {
    axis = NAMES.indexOf(hinted) as Axis
    why = `the file says ${hinted} is vertical`
  } else {
    const weight = [0, 0, 0]
    for (let i = 0; i < n; i += step) {
      const t = thinAxis(cloud.rotations, i, cloud.scales)
      if (!t) continue
      const ax = Math.abs(t[0]), ay = Math.abs(t[1]), az = Math.abs(t[2])
      const a = cloud.opacities[i]!
      if (ax > 0.9) weight[0]! += a
      else if (ay > 0.9) weight[1]! += a
      else if (az > 0.9) weight[2]! += a
    }
    // Prior: files are y-up/down far more often than z-up, and x almost never; objects
    // (rounded surfaces) give weak cues, so another axis must clearly win.
    weight[0]! /= 1.6
    weight[2]! /= 1.4
    axis = (weight[0]! >= weight[1]! && weight[0]! >= weight[2]! ? 0 : weight[1]! >= weight[2]! ? 1 : 2) as Axis
    const total = weight[0]! + weight[1]! + weight[2]!
    why = total > 0 ? `most flat splats lie across ${NAMES[axis]}` : 'no flat surfaces found, assumed y'
    if (total === 0) axis = 1
  }

  // 2. Its sign. Positions along the axis, without the huge splats far out (a captured sky dome).
  const sizes: number[] = []
  for (let i = 0; i < n; i += step) sizes.push(Math.max(cloud.scales[i * 3]!, cloud.scales[i * 3 + 1]!, cloud.scales[i * 3 + 2]!))
  const sortedSizes = [...sizes].sort((a, b) => a - b)
  const bigSize = sortedSizes[Math.floor(sortedSizes.length * 0.97)] ?? Infinity
  const all: number[] = []
  for (let i = 0, k = 0; i < n; i += step, k++) if (sizes[k]! <= bigSize) all.push(p[i * 3 + axis]!)
  const v = [...all].sort((a, b) => a - b)
  const q = (f: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))]!
  const lo = q(0.05), hi = q(0.95), median = q(0.5)
  const range = Math.max(1e-6, hi - lo)
  const skew = (median - (lo + hi) / 2) / range // < 0: bottom-heavy along +axis
  // Brightness of the top and bottom fifth (every splat, the sky included: it is above).
  const allV: number[] = []
  for (let i = 0; i < n; i += step) allV.push(p[i * 3 + axis]!)
  const sv = [...allV].sort((a, b) => a - b)
  const lo2 = sv[Math.floor(sv.length * 0.2)]!, hi2 = sv[Math.floor(sv.length * 0.8)]!
  let topL = 0, topN = 0, botL = 0, botN = 0
  for (let i = 0; i < n; i += step) {
    const y = p[i * 3 + axis]!
    const c = cloud.colors
    const l = 0.2126 * c[i * 3]! + 0.7152 * c[i * 3 + 1]! + 0.0722 * c[i * 3 + 2]!
    if (y >= hi2) ((topL += l), topN++)
    else if (y <= lo2) ((botL += l), botN++)
  }
  const bright = (topN ? topL / topN : 0) - (botN ? botL / botN : 0) // > 0: +axis is up
  const brightSure = Math.min(1, Math.abs(bright) / 0.12)
  const densitySure = Math.min(1, Math.abs(skew) / 0.15)
  const confidence = Math.max(brightSure, densitySure)
  let positive: boolean
  let side: string
  if (hint === NAMES[axis] || hint === `-${NAMES[axis]}`) {
    // The file says the sign: keep it unless the data strongly disagrees.
    positive = !hint.startsWith('-')
    const dataSays = brightSure >= 0.5 ? bright > 0 : densitySure >= 0.8 ? skew < 0 : positive
    if (dataSays !== positive && Math.max(brightSure, densitySure) > 0.8) positive = dataSays
    side = 'the file says which way is up'
  } else if (brightSure >= 0.5) {
    positive = bright > 0
    side = `the brighter side (sky, lights) is toward ${positive ? '+' : '-'}${NAMES[axis]}`
  } else if (densitySure >= 0.3) {
    positive = skew < 0
    side = `most splats sit toward ${positive ? '-' : '+'}${NAMES[axis]} (the ground)`
  } else {
    positive = fallback.replace('-', '') === NAMES[axis] ? !fallback.startsWith('-') : true
    side = 'the format convention decided the sign'
  }
  const up = `${positive ? '' : '-'}${NAMES[axis]}` as SplatUpAxis
  return { up, confidence, reason: `Up is ${up}: ${why}, and ${side}.` }
}
