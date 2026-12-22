/**
 * `dsp`, the second thing a program gets: ready-made pieces for working on samples. Everything here
 * takes sound (a Float32Array, [left, right] or an AudioBuffer) and gives new sound back: one channel
 * for one channel, a pair for a pair. Nothing is changed in place except by `add`, and nothing
 * changes the loudness unless it says so. Guide: ./guide.ts.
 */
import { applyFilter, noiseInto } from '../sound/synth'
import type { SoundFilter } from '../sound/format'
import { blastInto, engineInto, hitInto, voiceInto, type BlastOptions, type EngineOptions, type HitOptions, type VoiceOptions } from './models'
import { compress, crush, echo, flange, ring, saturate, space, transient, type CompressOptions, type CrushOptions, type EchoOptions, type FlangeOptions, type RingOptions, type SaturateOptions, type SpaceOptions, type TransientOptions } from './processors'
import { channelsOf, resample, type Sound, type SoundLike } from './sound'

export type FilterOptions = Partial<SoundFilter>
const FILTER_TYPES: readonly SoundFilter['type'][] = ['lowpass', 'highpass', 'bandpass', 'peak', 'notch', 'lowshelf', 'highshelf', 'formant']
export const NOISES = ['white', 'pink', 'brown', 'blue'] as const
/** Longest that one call may make, in seconds. */
const LONGEST = 720

export interface Placed {
  /** Seconds. */
  at?: number
  /** dB. */
  gain?: number
  /** -1 left .. 1 right. */
  pan?: number
}

export function makeDsp(sampleRate: number, random: () => number) {
  const db = (x: number): number => 10 ** (x / 20)
  const give = (channels: Float32Array[]): Sound => (channels.length > 1 ? [channels[0]!, channels[1]!] : channels[0]!)
  const read = (x: SoundLike, what: string): Float32Array[] => channelsOf(x, sampleRate, `dsp.${what}`)
  const copy = (x: SoundLike, what: string, ring = 0): Float32Array[] => read(x, what).map((c) => {
    const out = new Float32Array(c.length + Math.ceil(ring * sampleRate))
    out.set(c)
    return out
  })
  const seconds = (s: unknown, what: string): number => {
    if (typeof s !== 'number' || !(s > 0) || s > LONGEST) throw new RangeError(`dsp.${what}: seconds must be a number over 0 (at most ${LONGEST}), not ${String(s)}.`)
    return Math.max(1, Math.round(s * sampleRate))
  }
  const made = (s: unknown, what: string, fill: (buf: Float32Array) => void): Float32Array => {
    const buf = new Float32Array(seconds(s, what))
    fill(buf)
    return buf
  }
  /** Models come centred, and what is struck or blown up with its highest sample at -1 dB: how hard it was is not a level. */
  const centred = (buf: Float32Array, level?: number, loop = false): void => {
    // A loop is moved as a whole; anything else would be left standing off centre when it has died away.
    let low = 0
    if (loop) for (const v of buf) low += v / buf.length
    const slow = loop ? 0 : (2 * Math.PI * 12) / sampleRate
    let most = 0
    for (let i = 0; i < buf.length; i++) {
      low += (buf[i]! - low) * slow
      buf[i]! -= low
      most = Math.max(most, Math.abs(buf[i]!))
    }
    if (level !== undefined && most > 0) for (let i = 0; i < buf.length; i++) buf[i]! *= level / most
  }
  const peak = (x: SoundLike): number => read(x, 'peak').reduce((most, c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), most), 0)
  const gain = (x: SoundLike, decibels: number): Sound => give(read(x, 'gain').map((c) => c.map((v) => v * db(decibels))))

  return {
    /** Silence to write into, or `fill(t, i)` for every sample (t in seconds). */
    samples: (s: number, fill?: (t: number, i: number) => number): Float32Array => made(s, 'samples', (buf) => {
      if (fill) for (let i = 0; i < buf.length; i++) buf[i] = fill(i / sampleRate, i)
    }),
    noise: (s: number, color: (typeof NOISES)[number] = 'white'): Float32Array => {
      if (!NOISES.includes(color)) throw new TypeError(`dsp.noise: there is no "${String(color)}" noise. There is: ${NOISES.join(', ')}.`)
      return made(s, 'noise', (buf) => noiseInto(buf, color, random))
    },

    // Things that sound
    hit: (s: number, options: HitOptions = {}): Float32Array => made(s, 'hit', (buf) => { hitInto(buf, options, random, sampleRate); centred(buf, 0.89) }),
    blast: (s: number, options: BlastOptions = {}): Float32Array => made(s, 'blast', (buf) => { blastInto(buf, options, random, sampleRate); centred(buf, 0.89) }),
    /** `loop: true` fits whole turns into the length, so it can go round. */
    engine: (s: number, { loop = false, ...options }: EngineOptions & { loop?: boolean } = {}): Float32Array => made(s, 'engine', (buf) => { engineInto(buf, options, random, sampleRate, loop ? buf.length / sampleRate : null); centred(buf, undefined, loop) }),
    voice: (s: number, options: VoiceOptions = {}): Float32Array => made(s, 'voice', (buf) => voiceInto(buf, options, random, sampleRate)),

    // What is done to sound
    filter: (x: SoundLike, options: FilterOptions): Sound => {
      const filter: SoundFilter = { type: 'lowpass', cutoff: 2000, q: 0.707, gain: 0, vowel: 'a', ...options }
      if (!FILTER_TYPES.includes(filter.type)) throw new TypeError(`dsp.filter: there is no type "${String(filter.type)}". There are: ${FILTER_TYPES.join(', ')}.`)
      const out = copy(x, 'filter')
      for (const c of out) applyFilter(c, filter, random, sampleRate)
      return give(out)
    },
    saturate: (x: SoundLike, options: SaturateOptions = {}): Sound => { const out = copy(x, 'saturate'); saturate(out, options); return give(out) },
    transient: (x: SoundLike, options: TransientOptions = {}): Sound => { const out = copy(x, 'transient'); transient(out, options, sampleRate); return give(out) },
    compress: (x: SoundLike, options: CompressOptions = {}): Sound => { const out = copy(x, 'compress'); compress(out, options, sampleRate); return give(out) },
    crush: (x: SoundLike, options: CrushOptions = {}): Sound => { const out = copy(x, 'crush'); crush(out, options, sampleRate); return give(out) },
    ring: (x: SoundLike, options: RingOptions = {}): Sound => { const out = copy(x, 'ring'); ring(out, options, sampleRate); return give(out) },
    flange: (x: SoundLike, options: FlangeOptions = {}): Sound => { const out = copy(x, 'flange', 0.05); flange(out, options, random, sampleRate); return give(out) },
    /** Rings on after the sound until the repeats have died away. */
    echo: (x: SoundLike, options: EchoOptions = {}): Sound => {
      const { time = 0.18, feedback = 0.35 } = options
      if (!(feedback >= 0 && feedback < 1)) throw new RangeError('dsp.echo: feedback must be from 0 to under 1.')
      const out = copy(x, 'echo', Math.min(30, time * 1.07 * Math.max(1, Math.ceil(Math.log(0.001) / Math.log(Math.max(0.001, feedback))))))
      echo(out, options, sampleRate)
      return give(out)
    },
    space: (x: SoundLike, options: SpaceOptions = {}): Sound => space(read(x, 'space'), options, sampleRate),
    /** Up or down by semitones, faster or slower with it, as when a tape changes speed. */
    pitch: (x: SoundLike, semitones: number): Sound => give(read(x, 'pitch').map((c) => resample(c, 2 ** (semitones / 12)).slice())),
    reverse: (x: SoundLike): Sound => give(copy(x, 'reverse').map((c) => c.reverse())),
    /** From `from` to `to`, in seconds. */
    cut: (x: SoundLike, from: number, to = Infinity): Sound => give(read(x, 'cut').map((c) => c.slice(Math.max(0, Math.round(from * sampleRate)), Math.min(c.length, Math.round(to * sampleRate))))),
    /** Seconds of fading in and out. */
    fade: (x: SoundLike, fadeIn = 0.002, fadeOut = 0.01): Sound => {
      const out = copy(x, 'fade')
      for (const c of out) {
        const a = Math.min(c.length, Math.round(fadeIn * sampleRate))
        const b = Math.min(c.length, Math.round(fadeOut * sampleRate))
        for (let i = 0; i < a; i++) c[i]! *= 0.5 - 0.5 * Math.cos((Math.PI * i) / a)
        for (let i = 0; i < b; i++) c[c.length - 1 - i]! *= 0.5 - 0.5 * Math.cos((Math.PI * i) / b)
      }
      return give(out)
    },
    /** Volume over time through points [seconds, 0..1], in straight lines. */
    envelope: (x: SoundLike, points: [number, number][]): Sound => {
      const list = [...points].sort((a, b) => a[0] - b[0])
      if (!list.length) throw new TypeError('dsp.envelope needs points: [[0, 0], [0.01, 1], [0.5, 0]].')
      const out = copy(x, 'envelope')
      for (const c of out) {
        let k = 0
        for (let i = 0; i < c.length; i++) {
          const t = i / sampleRate
          while (k < list.length && list[k]![0] <= t) k++
          const [a, b] = [list[k - 1], list[k]]
          c[i]! *= !a ? b![1] : !b ? a[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0])
        }
      }
      return give(out)
    },
    gain,
    peak,
    /** Seconds until a sound (or what a source plays) is as loud as `share` of its peak: where a bow or a horn is heard to start. */
    speaks: (x: SoundLike | { buffer: AudioBuffer | null }, share = 0.4): number => {
      const sound = x && typeof x === 'object' && 'buffer' in x && !ArrayBuffer.isView(x) ? x.buffer : x
      if (!sound) throw new TypeError('dsp.speaks: this source has nothing to play.')
      const channels = read(sound as SoundLike, 'speaks')
      const least = peak(channels) * Math.min(1, share)
      const first = least > 0 ? Math.min(...channels.map((c) => c.findIndex((v) => Math.abs(v) >= least)).filter((i) => i >= 0)) : 0
      return first / sampleRate
    },
    /** So that the highest sample is at `peakDb` (dBFS). */
    normalize: (x: SoundLike, peakDb = -3): Sound => gain(x, peakDb - 20 * Math.log10(Math.max(1e-9, peak(x)))),
    /** One channel placed between the ears; of a pair, the balance. */
    pan: (x: SoundLike, place: number): Sound => {
      const c = read(x, 'pan')
      const [l, r] = [Math.min(1, 1 - place), Math.min(1, 1 + place)]
      return [c[0]!.map((v) => v * l), (c[1] ?? c[0]!).map((v) => v * r)]
    },
    /** Adds a sound into another, in place. What does not fit at the end is left out. */
    add: (target: Sound, x: SoundLike, { at = 0, gain: level = 0, pan = 0 }: Placed = {}): Sound => {
      const into = Array.isArray(target) ? target : [target]
      const from = read(x, 'add')
      const start = Math.round(at * sampleRate)
      const g = db(level)
      const sides = [Math.min(1, 1 - pan), Math.min(1, 1 + pan)]
      into.forEach((out, ch) => {
        const c = from[ch] ?? from[0]!
        const both = into.length === 1 && from.length > 1 ? from[1]! : null
        const side = into.length > 1 ? g * sides[ch]! : g
        for (let i = Math.max(0, -start); i < c.length && start + i < out.length; i++) out[start + i]! += (both ? (c[i]! + both[i]!) / 2 : c[i]!) * side
      })
      return target
    },
    /** Sounds together in a pair as long as the longest needs: a list of sounds, or of [sound, { at, gain, pan }]. */
    mix(list: (SoundLike | [SoundLike, Placed])[]): Sound {
      const items = list.map((item): { x: Float32Array[]; how: Placed } => {
        const placed = Array.isArray(item) && item.length === 2 && !!item[1] && typeof item[1] === 'object' && !ArrayBuffer.isView(item[1]) && !Array.isArray(item[1])
        return placed ? { x: read((item as [SoundLike, Placed])[0], 'mix'), how: (item as [SoundLike, Placed])[1] } : { x: read(item as SoundLike, 'mix'), how: {} }
      })
      const n = Math.max(1, ...items.map(({ x, how }) => Math.round((how.at ?? 0) * sampleRate) + x[0]!.length))
      const out: Sound = [new Float32Array(n), new Float32Array(n)]
      for (const { x, how } of items) this.add(out, give(x), how)
      return out
    },
    /** Steady sound (rain, a motor, a hum) as long as you need, going round without a seam: `blend` seconds of its end are faded into its start, as often as it takes to fill `s`. */
    loop: (x: SoundLike, s: number, blend = 0.5): Sound => {
      const n = seconds(s, 'loop')
      return give(read(x, 'loop').map((c) => {
        const over = Math.max(1, Math.min(c.length >> 1, n, c.length > n ? c.length - n : Infinity, Math.round(blend * sampleRate)))
        const rounds = Math.ceil(n / Math.max(1, c.length - over))
        const out = new Float32Array(n)
        for (let k = 0; k < rounds; k++) {
          const from = Math.round((k * n) / rounds)
          const span = Math.round(((k + 1) * n) / rounds) - from
          for (let i = 0; i < span + over; i++) {
            const angle = i < over ? (Math.PI * (i + 0.5)) / (2 * over) : i >= span ? (Math.PI * (i - span + 0.5)) / (2 * over) + Math.PI / 2 : Math.PI / 2
            out[(from + i) % n]! += (c[i] ?? 0) * Math.sin(angle)
          }
        }
        return out
      }))
    },
  }
}
export type Dsp = ReturnType<typeof makeDsp>
