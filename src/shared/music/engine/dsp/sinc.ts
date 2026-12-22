/** Weights that read a recording between its samples: what every recorded sound is tuned with. */
export const SINC_TAPS = 12
export const SINC_PHASES = 2048
let kernel: Float32Array | undefined

/** Windowed-sinc weights for every fraction of a sample. */
export function sinc(): Float32Array {
  if (kernel) return kernel
  kernel = new Float32Array((SINC_PHASES + 1) * SINC_TAPS)
  for (let p = 0; p <= SINC_PHASES; p++) {
    let sum = 0
    for (let k = 0; k < SINC_TAPS; k++) {
      const d = p / SINC_PHASES - (k - SINC_TAPS / 2 + 1)
      const x = Math.PI * d
      const w = 0.42 + 0.5 * Math.cos((2 * x) / SINC_TAPS) + 0.08 * Math.cos((4 * x) / SINC_TAPS)
      kernel[p * SINC_TAPS + k] = (d === 0 ? 1 : Math.sin(x) / x) * w
      sum += kernel[p * SINC_TAPS + k]!
    }
    for (let k = 0; k < SINC_TAPS; k++) kernel[p * SINC_TAPS + k]! /= sum
  }
  return kernel
}
