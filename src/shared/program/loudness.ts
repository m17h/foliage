/** How loud a sound seems, for sounds too short to have a loudness of their own. */
import { kPower } from '../music/engine/analysis/loudness'
import type { Stereo } from '../music/engine/types'

/** Loudest `seconds` of a sound as ears weigh it, dB (the scale of LUFS). */
export function loudest(audio: Stereo, seconds = 0.1): number {
  const power = kPower(audio)
  const size = Math.min(power.length, Math.max(1, Math.round(seconds * audio.sampleRate)))
  let sum = 0
  let most = 0
  for (let i = 0; i < power.length; i++) {
    sum += power[i]!
    if (i >= size) sum -= power[i - size]!
    if (sum > most) most = sum
  }
  return most > 1e-12 ? Math.round((10 * Math.log10(most / size) - 0.691) * 10) / 10 : -70
}
