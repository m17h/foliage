/**
 * Parts as they came (from a program, or from audio files) made ready to play: as long as the sound,
 * with what rings on after the end of a loop laid over its start. Behind an intro the loop's start is
 * played once more after the end, and the ringing lies on that.
 */
import { LIMITS_TEXT, PROGRAM_LIMITS } from './format'

export interface PartSound {
  name: string
  /** One channel or two. */
  channels: Float32Array[]
}

export interface Rendered extends PartSound {
  /** It never ends by itself. */
  endless: boolean
}

/** -90 dB: quieter than this at the end is silence. */
export const QUIET = 3e-5

export const listed = (names: readonly string[]): string => names.map((n) => (n ? `"${n}"` : 'The sound')).join(', ')
/** A part's name in a message. */
export const called = (name: string): string => (name ? `"${name}"` : 'The sound')

/** The whole sound of a part, `samples` + `again` long, with what rings over the end laid on the loop's start. */
function goRound(channels: Float32Array[], samples: number, intro: number, again: number, blend: number): Float32Array[] {
  const round = samples - intro
  return channels.map((x) => {
    const out = new Float32Array(samples + again)
    out.set(x.subarray(0, samples))
    // Behind an intro the loop's start comes once more, and that is what the end rings over.
    const into = intro > 0 ? samples : 0
    if (intro > 0) out.set(out.subarray(intro, intro + again), samples)
    if (blend > 0) {
      for (let i = 0; i < blend; i++) {
        const angle = (Math.PI * (i + 0.5)) / (2 * blend)
        out[into + i] = out[into + i]! * Math.sin(angle) + (x[samples + i] ?? 0) * Math.cos(angle)
      }
      return out
    }
    for (let i = samples; i < x.length; i++) {
      const at = (i - samples) % round
      if (intro === 0 || at < again) out[into + at]! += x[i]!
    }
    return out
  })
}

/** Takes out what is no number. */
export function cleanPart(part: PartSound, rate: number, faults: string[]): void {
  let broken = 0
  let first = 0
  for (const c of part.channels) {
    for (let i = 0; i < c.length; i++) {
      if (c[i]! > -1000 && c[i]! < 1000) continue
      if (!broken++) first = i
      c[i] = 0
    }
  }
  if (broken) faults.push(`${called(part.name)} has ${broken} samples that are not sound (not a number, or over 1000), the first at ${(first / rate).toFixed(2)} s; they are silent now. Look for a filter that runs away or a division by zero.`)
}

/** Samples until it is no longer heard. */
function heard({ channels }: PartSound): number {
  let end = 0
  for (const c of channels) {
    let i = c.length
    while (i > end && !(Math.abs(c[i - 1]!) > QUIET)) i--
    end = i
  }
  return end
}

export interface Laid {
  parts: PartSound[]
  /** One round of a loop; of a sound that plays once, its longest part. */
  samples: number
  again: number
  /** Samples of ringing that were laid over the loop's start. */
  tail: number
  faults: string[]
  notes: string[]
}

/** `samples` null: as long as the longest part. `least`: samples of the loop's start to have again behind an intro at least. */
export function layParts(raw: readonly Rendered[], how: { samples: number | null; loops: boolean; intro: number; sampleRate: number; least: number; file: string }): Laid {
  const { loops, intro, sampleRate, file } = how
  const faults: string[] = []
  const notes: string[] = []
  const samples = how.samples ?? Math.max(...raw.map((r) => r.channels[0]!.length))
  const total = raw.reduce((sum, r) => sum + Math.max(samples, r.channels[0]!.length), 0) / sampleRate / 60
  if (samples > PROGRAM_LIMITS.seconds * sampleRate) throw new Error(`${file} made ${Math.round(samples / sampleRate)} s of sound. The most there is: ${LIMITS_TEXT}.`)
  if (total > PROGRAM_LIMITS.partMinutes) throw new Error(`${file} made ${Math.round(total)} minutes of sound in its ${raw.length} parts together. The most there is: ${LIMITS_TEXT}.`)
  const ends = raw.map(heard)
  let again = 0
  let tail = 0
  let parts: PartSound[]
  if (loops) {
    const round = samples - intro
    const blend = Math.min(sampleRate, round >> 2)
    const tails = raw.map((r, i) => (r.endless ? blend : Math.max(0, ends[i]! - samples)))
    tail = Math.max(0, ...tails.filter((_, i) => !raw[i]!.endless))
    if (intro > 0) again = Math.min(round, Math.max(how.least, ...tails))
    parts = raw.map((r) => ({ name: r.name, channels: goRound(r.channels, samples, intro, again, r.endless ? blend : 0) }))
    const goesOn = raw.filter((r) => r.endless).map((r) => r.name)
    if (goesOn.length) notes.push(`${listed(goesOn)} ${goesOn.length > 1 ? 'never end by themselves' : 'never ends by itself'} (a source without stop), so ${(blend / sampleRate).toFixed(1)} s after the end are blended into the loop's start.`)
    const long = raw.filter((r, i) => tails[i]! > round && !r.endless).map((r) => r.name)
    if (long.length) notes.push(`${listed(long)} ${long.length > 1 ? 'ring' : 'rings'} on for longer than the loop lasts; all of it is laid over the loop.`)
    const short = raw.filter((r, i) => ends[i]! > 0 && r.channels[0]!.length < samples * 0.5).map((r) => `${called(r.name)} (${(r.channels[0]!.length / sampleRate).toFixed(1)} s)`)
    if (short.length) notes.push(`Shorter than the loop, so silent after that: ${short.join(', ')}.`)
  } else {
    const cut = raw.filter((r) => r.endless).map((r) => r.name)
    if (cut.length) faults.push(`${listed(cut)} did not end after ${(samples / sampleRate).toFixed(1)} s (a source without stop), and was faded out there within 0.05 s.`)
    parts = raw.map((r, i) => {
      const end = r.endless ? samples : Math.max(1, ends[i]!)
      const channels = r.channels.map((c) => c.slice(0, end))
      if (r.endless) for (const c of channels) for (let k = 0, n = Math.min(end, Math.round(sampleRate * 0.05)); k < n; k++) c[end - 1 - k]! *= k / n
      return { name: r.name, channels }
    })
  }
  for (const part of parts) cleanPart(part, sampleRate, faults)
  const mute = parts.filter((p) => p.channels.every((c) => c.every((v) => Math.abs(v) < 1e-4))).map((p) => p.name)
  if (mute.length) faults.push(`${listed(mute)} ${mute.length > 1 ? 'are' : 'is'} silent.`)
  return { parts, samples: loops ? samples : Math.max(...parts.map((p) => p.channels[0]!.length)), again, tail, faults, notes }
}
