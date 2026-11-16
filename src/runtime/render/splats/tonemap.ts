/**
 * Splats are pre-lit: their colours are what the capture looked like on a
 * screen. The engine draws the scene in linear HDR and tone maps at the end
 * (render/world/post.ts), which would flatten and darken a splat drawn with
 * its colours as they are. So each colour is first passed through the
 * inverse of the tone mapping curve: tone mapped again at the end it comes
 * out as captured (under the neutral exposure), while the mood's light,
 * exposure, fog and grade still change it like everything else.
 *
 * The curves are three's (tonemapping_pars_fragment), ported exactly. All
 * three keep grey grey, so the inverse is taken on the grey curve and used
 * per channel (a close match for the slightly saturated colours of scans).
 */

export type ToneCurve = 'neutral' | 'filmic' | 'agx'
/** Order of the rows in the inverse table (matches TONE_MAPPING_INDEX in render/world/settings.ts). */
export const TONE_CURVES: ToneCurve[] = ['neutral', 'filmic', 'agx']
export const INVERSE_LUT_SIZE = 256
/** Largest HDR value a display colour of 1 becomes. */
export const INVERSE_CAP = 3

type V3 = [number, number, number]
const mul = (m: number[], v: V3): V3 => [
  // column-major mat3 * v
  m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
  m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
  m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2],
]
const sat = (x: number) => Math.min(1, Math.max(0, x))

export function neutralToneMap(c: V3): V3 {
  const start = 0.8 - 0.04
  const desat = 0.15
  let [r, g, b] = c
  const x = Math.min(r, g, b)
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04
  r -= offset
  g -= offset
  b -= offset
  const peak = Math.max(r, g, b)
  if (peak < start) return [r, g, b]
  const d = 1 - start
  const newPeak = 1 - (d * d) / (peak + d - start)
  const k = newPeak / peak
  r *= k
  g *= k
  b *= k
  const t = 1 - 1 / (desat * (peak - newPeak) + 1)
  return [r + (newPeak - r) * t, g + (newPeak - g) * t, b + (newPeak - b) * t]
}

const ACES_IN = [0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777]
const ACES_OUT = [1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602]
export function filmicToneMap(c: V3): V3 {
  let v = mul(ACES_IN, [c[0] / 0.6, c[1] / 0.6, c[2] / 0.6])
  v = v.map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081)) as V3
  v = mul(ACES_OUT, v)
  return [sat(v[0]), sat(v[1]), sat(v[2])]
}

const REC2020_TO_SRGB = [1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187]
const SRGB_TO_REC2020 = [0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0113, 0.8956]
const AGX_INSET = [0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859]
const AGX_OUTSET = [1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405]
export function agxToneMap(c: V3): V3 {
  const minEv = -12.47393, maxEv = 4.026069
  let v = mul(SRGB_TO_REC2020, c)
  v = mul(AGX_INSET, v)
  v = v.map((x) => {
    let t = (Math.log2(Math.max(x, 1e-10)) - minEv) / (maxEv - minEv)
    t = sat(t)
    const x2 = t * t, x4 = x2 * x2
    return 15.5 * x4 * x2 - 40.14 * x4 * t + 31.96 * x4 - 6.868 * x2 * t + 0.4298 * x2 + 0.1191 * t - 0.00232
  }) as V3
  v = mul(AGX_OUTSET, v)
  v = v.map((x) => Math.pow(Math.max(0, x), 2.2)) as V3
  v = mul(REC2020_TO_SRGB, v)
  return [sat(v[0]), sat(v[1]), sat(v[2])]
}

export function toneMap(curve: ToneCurve, c: V3): V3 {
  return curve === 'filmic' ? filmicToneMap(c) : curve === 'agx' ? agxToneMap(c) : neutralToneMap(c)
}

/** Grey curve: linear HDR in, linear display out. */
function grey(curve: ToneCurve, x: number): number {
  return toneMap(curve, [x, x, x])[1]
}

/** The input (linear HDR) that the curve maps to display-linear `y` (bisection on the grey curve). */
export function inverseToneMap(curve: ToneCurve, y: number): number {
  if (y <= 0) return 0
  let lo = 0, hi = 64
  const top = grey(curve, hi)
  if (y >= top) return hi
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (grey(curve, mid) < y) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * The inverse table: `INVERSE_LUT_SIZE` entries per curve, row by row
 * (neutral, filmic, agx). Entry i is the inverse at display-linear
 * y = (i / (size - 1)) ^ 2.2 (finer steps in the darks). Capped at 3: captured
 * whites stay bright without turning into lamps that bloom.
 */
export function inverseToneLut(): Float32Array {
  const out = new Float32Array(INVERSE_LUT_SIZE * TONE_CURVES.length)
  TONE_CURVES.forEach((curve, row) => {
    for (let i = 0; i < INVERSE_LUT_SIZE; i++) {
      const y = Math.pow(i / (INVERSE_LUT_SIZE - 1), 2.2)
      out[row * INVERSE_LUT_SIZE + i] = Math.min(INVERSE_CAP, inverseToneMap(curve, Math.min(y, 0.995)))
    }
  })
  return out
}
