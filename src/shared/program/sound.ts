/** What counts as sound in a program: one channel of samples, a pair [left, right], `{ left, right }`, or an AudioBuffer. */
import { AudioBuffer } from '../music/code/graph'
import { reader } from './models'

/** One channel, or [left, right]. */
export type Sound = Float32Array | [Float32Array, Float32Array]
/** Everything a program may hand over as sound. */
export type SoundLike = Sound | Float64Array | number[] | Float32Array[] | AudioBuffer | { left: ArrayLike<number>; right?: ArrayLike<number>; sampleRate?: number }

const isSamples = (x: unknown): x is Float32Array | Float64Array | number[] => x instanceof Float32Array || x instanceof Float64Array || (Array.isArray(x) && (x.length === 0 || typeof x[0] === 'number'))
const floats = (x: ArrayLike<number>): Float32Array => (x instanceof Float32Array ? x : Float32Array.from(x))

/** The channels of a sound (one or two) with the rate they are at, or null for something that is no sound. Not copied. */
export function readSound(x: unknown): { channels: Float32Array[]; sampleRate: number | null } | null {
  if (isSamples(x)) return { channels: [floats(x)], sampleRate: null }
  if (Array.isArray(x)) return x.length > 0 && x.length <= 2 && x.every(isSamples) ? { channels: x.map(floats), sampleRate: null } : null
  if (x instanceof AudioBuffer) return { channels: Array.from({ length: Math.min(2, x.numberOfChannels) }, (_, i) => x.getChannelData(i)), sampleRate: x.sampleRate }
  if (!x || typeof x !== 'object') return null
  const { left, right, L, R, sampleRate } = x as { left?: unknown; right?: unknown; L?: unknown; R?: unknown; sampleRate?: unknown }
  const pair = [left ?? L, right ?? R].filter((c) => c !== undefined && c !== null)
  if (!pair.length || !pair.every(isSamples)) return null
  return { channels: (pair as ArrayLike<number>[]).map(floats), sampleRate: typeof sampleRate === 'number' ? sampleRate : null }
}

/** `data` read `rate` times as fast: another sample rate, or another pitch. */
export function resample(data: Float32Array, rate: number): Float32Array {
  if (Math.abs(rate - 1) < 1e-9) return data
  const out = new Float32Array(Math.max(1, Math.round(data.length / rate)))
  const at = reader(data, rate)
  for (let i = 0; i < out.length; i++) out[i] = at(i * rate)
  return out
}

/** The sound at `sampleRate`, both channels equally long. Throws, naming `what`, for something else. */
export function channelsOf(x: unknown, sampleRate: number, what: string): Float32Array[] {
  const sound = readSound(x)
  if (!sound) throw new TypeError(`${what} needs sound: a Float32Array, [left, right] or an AudioBuffer, not ${x === null ? 'null' : Array.isArray(x) ? `a list of ${x.length}` : typeof x}.`)
  const rate = (sound.sampleRate ?? sampleRate) / sampleRate
  const channels = sound.channels.map((c) => resample(c, rate))
  const n = Math.max(...channels.map((c) => c.length))
  return channels.map((c) => {
    if (c.length === n) return c
    const longer = new Float32Array(n)
    longer.set(c)
    return longer
  })
}
