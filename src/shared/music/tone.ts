/**
 * The last touch a mastering engineer gives a mix: a little air when it is dull, a little less
 * 250 Hz when it is thick. Measured from the whole song and gentle on purpose (at most 6 dB up,
 * 3 dB down); `"master": { "tone": "as-is" }` leaves a mix alone.
 */
import { Biquad } from './engine/dsp/biquad'
import type { Stereo } from './engine/types'

export interface Tone {
  /** dB added above about 4 kHz. */
  air: number
  /** dB taken around 260 Hz. */
  thick: number
}

/** How far the air (5 to 14 kHz) sits under the middle (400 Hz to 3 kHz) in a clear mix, in dB. */
const AIR = -18

function power(x: Float32Array): number {
  let sum = 0
  for (let i = 0; i < x.length; i++) sum += x[i]! * x[i]!
  return 10 * Math.log10(Math.max(1e-12, sum / Math.max(1, x.length)))
}

function band(x: Float32Array, rate: number, from: number, to: number): number {
  const y = x.slice()
  for (const q of [0.5412, 1.3066]) {
    new Biquad(rate, 'highpass', from, q).processBuffer(y)
    new Biquad(rate, 'lowpass', to, q).processBuffer(y)
  }
  return power(y)
}

export function findTone(mixes: readonly Stereo[]): Tone {
  const rate = mixes[0]!.sampleRate
  const mono = new Float32Array(Math.max(...mixes.map((m) => m.L.length)))
  for (const { L, R } of mixes) for (let i = 0; i < L.length; i++) mono[i]! += L[i]! + R[i]!
  const middle = band(mono, rate, 400, 3000)
  const air = band(mono, rate, 5000, 14000) - middle
  const thick = band(mono, rate, 170, 400) - middle
  return { air: Math.max(0, Math.min(6, (AIR - air) * 0.7)), thick: Math.max(0, Math.min(3, (thick - 1) * 0.5)) }
}

/** In place. A loop is filtered as if it had already been playing, so the seam stays clean. */
export function applyTone(audio: Stereo, tone: Tone, loop: boolean): void {
  const rate = audio.sampleRate
  for (const x of [audio.L, audio.R]) {
    for (const filter of [
      ...(tone.air > 0.3 ? [new Biquad(rate, 'highshelf', 4200, 0.6, tone.air)] : []),
      ...(tone.thick > 0.3 ? [new Biquad(rate, 'peak', 260, 0.8, -tone.thick)] : []),
    ]) {
      if (loop) filter.processBuffer(x.slice(-Math.min(x.length, rate)))
      filter.processBuffer(x)
    }
  }
}
