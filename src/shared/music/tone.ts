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

/** Samples filtered at a time: a small piece goes through all filters without leaving the processor's own memory. */
const PIECE = 4096

/** Measures how loud a mix is between two frequencies. */
export interface BandWork {
  kind: 'band'
  audio: Float32Array
  sampleRate: number
  from: number
  to: number
}

/** Power between two frequencies, in dB. */
export function bandPower({ audio, sampleRate, from, to }: BandWork): number {
  const filters = [0.5412, 1.3066].flatMap((q) => [new Biquad(sampleRate, 'highpass', from, q), new Biquad(sampleRate, 'lowpass', to, q)])
  const room = new Float32Array(PIECE)
  let sum = 0
  for (let at = 0; at < audio.length; at += PIECE) {
    const y = room.subarray(0, Math.min(PIECE, audio.length - at))
    y.set(audio.subarray(at, at + y.length))
    for (const filter of filters) filter.processBuffer(y)
    for (let i = 0; i < y.length; i++) sum += y[i]! * y[i]!
  }
  return 10 * Math.log10(Math.max(1e-12, sum / Math.max(1, audio.length)))
}

/** What has to be measured to find the tone of these mixes together: `toneOf` takes the answers. */
export function toneBands(mixes: readonly Stereo[]): [BandWork, BandWork, BandWork] {
  const { sampleRate } = mixes[0]!
  const audio = new Float32Array(Math.max(...mixes.map((m) => m.L.length)))
  for (const { L, R } of mixes) for (let i = 0; i < L.length; i++) audio[i]! += L[i]! + R[i]!
  const band = (from: number, to: number): BandWork => ({ kind: 'band', audio, sampleRate, from, to })
  return [band(400, 3000), band(5000, 14000), band(170, 400)]
}

export function toneOf([middle, high, low]: readonly [number, number, number]): Tone {
  return { air: Math.max(0, Math.min(6, (AIR - (high - middle)) * 0.7)), thick: Math.max(0, Math.min(3, (low - middle - 1) * 0.5)) }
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
