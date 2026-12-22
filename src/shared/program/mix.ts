/**
 * The parts a program made, put together as the person set them: level and mute per part, one stem
 * per layer, then the program's own `master`. Nothing else touches the sound, except that a mix over
 * full scale is turned down as a whole, and that is said.
 */
import { type Stereo, type TrackAudio } from '../music/engine/types'
import type { SoundPart } from './format'

/** A part ready to play, fetched when it is its turn: together they can be too much for the memory. */
export interface MadePart {
  name: string
  /** A single channel is on both sides (`L` and `R` are the same array). */
  audio(): Promise<TrackAudio>
}

export interface MixedStem {
  /** The layer's name; '' always plays. */
  layer: string
  audio: Stereo
}

export interface Mixed {
  stems: MixedStem[]
  /** All stems together. */
  mix: Stereo
  /** dB the whole was turned down by, so it does not clip. */
  down: number
}

/** Runs the program's `master` over a mix that is as long as it should come back. */
export type RunMaster = (mix: Stereo) => Promise<Stereo>

const dbToGain = (db: number): number => 10 ** (db / 20)
/** Seconds of a loop the master hears before its start, so it has its level there. */
const RUN_IN = 10
/** Seconds after its end, for one that looks ahead. */
const RUN_OUT = 1
const GLIDE = 0.03

export const settingsOf = (parts: readonly SoundPart[], name: string): SoundPart | undefined => parts.find((p) => p.name === name) ?? parts.find((p) => p.name.toLowerCase() === name.toLowerCase())
/** The gain a part plays with, 0 when it is muted. */
export const gainOf = (setting: SoundPart | undefined): number => (setting?.mute ? 0 : dbToGain(setting?.gain ?? 0))

/** Seconds before a section in which its level is reached. */
const RAMP = 0.03

/**
 * A part with its own level in each section (`from`, in samples: the level holds until the next one). Behind the end the
 * loop goes on at `intro`, so the level there is reached before it goes round.
 */
export function leveled(audio: TrackAudio, sections: readonly { from: number; db: number }[], { loops, intro }: Pick<LoopPlace, 'loops' | 'intro'>, samples: number): TrackAudio {
  if (sections.every((s) => s.db === 0)) return audio
  const at = (i: number): number => dbToGain(sections.findLast((s) => s.from <= i)?.db ?? 0)
  const steps = [...sections.map((s) => ({ from: s.from, gain: dbToGain(s.db) })), ...(loops ? [{ from: samples, gain: at(intro) }, ...sections.filter((s) => s.from > intro).map((s) => ({ from: samples + s.from - intro, gain: dbToGain(s.db) }))] : [])]
  const ramp = Math.round(RAMP * audio.sampleRate)
  const { L, R } = audio
  const scale = 'scale' in audio ? audio.scale : 1
  const curve = new Float32Array(L.length)
  let k = 0
  for (let i = 0; i < curve.length; i++) {
    while (k + 1 < steps.length && steps[k + 1]!.from <= i) k++
    const [now, next] = [steps[k]!.gain, steps[k + 1]]
    const left = next ? next.from - i : Infinity
    curve[i] = left < ramp ? next!.gain + (now - next!.gain) * (left / ramp) : now
  }
  const turned = (x: { [i: number]: number }): Float32Array<ArrayBuffer> => Float32Array.from(curve, (g, i) => x[i]! * scale * g)
  const left = turned(L)
  return { sampleRate: audio.sampleRate, L: left, R: R === L ? left : turned(R) }
}

/** Samples in which a moment's level is reached and left again. */
const MOMENT_RAMP = 0.02

/** A part turned up or down for a moment (`from` to `to` in samples): a glide lies just outside each, so the moment itself has its level. */
export function momentary(audio: TrackAudio, moments: readonly { from: number; to: number; db: number }[], { loops, intro }: Pick<LoopPlace, 'loops' | 'intro'>, samples: number): TrackAudio {
  const { L, R } = audio
  const scale = 'scale' in audio ? audio.scale : 1
  const ramp = Math.round(MOMENT_RAMP * audio.sampleRate)
  const curve = new Float32Array(L.length).fill(scale)
  // Behind the end the loop's start comes again.
  const all = loops ? moments.flatMap((m) => [m, { ...m, from: m.from + samples - intro, to: m.to + samples - intro }].filter((x, i) => !i || (m.to > intro && x.from < L.length))) : moments
  for (const { from, to, db } of all) {
    const gain = dbToGain(db)
    for (let i = Math.max(0, from - ramp); i < Math.min(curve.length, to + ramp); i++) {
      const out = i < from ? (from - i) / ramp : i > to ? (i - to) / ramp : 0
      curve[i]! *= gain + (1 - gain) * out
    }
  }
  const turned = (x: { [i: number]: number }): Float32Array<ArrayBuffer> => Float32Array.from(curve, (g, i) => x[i]! * g)
  const left = turned(L)
  return { sampleRate: audio.sampleRate, L: left, R: R === L ? left : turned(R) }
}

function addInto(out: Stereo, audio: TrackAudio, gain: number): void {
  const { L, R } = audio
  const g = gain * ('scale' in audio ? audio.scale : 1)
  const n = Math.min(L.length, out.L.length)
  for (let i = 0; i < n; i++) {
    out.L[i]! += L[i]! * g
    out.R[i]! += R[i]! * g
  }
}

const silence = (length: number, sampleRate: number): Stereo => ({ sampleRate, L: new Float32Array(length), R: new Float32Array(length) })

export interface LoopPlace {
  loops: boolean
  /** Samples: where the loop starts for the first time, and how much of it follows the end once more (./lay.ts). */
  intro: number
  again: number
}

/** The master over a loop: heard as if it had gone round before, and cut to the same length. */
async function masterRound(mix: Stereo, { loops, intro, again }: LoopPlace, run: RunMaster): Promise<Stereo> {
  if (!loops) return run(mix)
  const { sampleRate } = mix
  const n = mix.L.length
  const before = intro > 0 ? 0 : Math.min(n, RUN_IN * sampleRate)
  const after = Math.min(n - intro - again || n, RUN_OUT * sampleRate)
  const around = (x: Float32Array): Float32Array => {
    const out = new Float32Array(before + n + after)
    out.set(x.subarray(n - before))
    out.set(x, before)
    // What follows the end is where the loop goes on.
    out.set(x.subarray(intro + again, intro + again + after), before + n)
    return out
  }
  const done = await run({ sampleRate, L: around(mix.L), R: around(mix.R) })
  const glide = Math.min(after, Math.round(GLIDE * sampleRate))
  const cut = (x: Float32Array): Float32Array => {
    const out = x.slice(before, before + n)
    if (intro > 0) {
      // The end glides into what comes before the place it jumps to.
      const to = intro + again
      const m = Math.min(to, glide)
      for (let i = 1; i <= m; i++) out[n - i] = out[n - i]! + (out[to - i]! - out[n - i]!) * (1 - i / (m + 1))
    } else for (let i = 0; i < glide; i++) out[i] = out[i]! + ((x[before + n + i] ?? 0) - out[i]!) * (1 - i / glide)
    return out
  }
  return { sampleRate, L: cut(done.L), R: cut(done.R) }
}

export interface HeardPart {
  name: string
  layer: string
  gain: number
  audio: TrackAudio
}

/** `length`: samples of the longest part. `onPart` sees every part that is heard. */
export async function mixParts(parts: readonly MadePart[], length: number, sampleRate: number, settings: readonly SoundPart[], layers: readonly string[], place: LoopPlace, master: RunMaster | null, onPart?: (part: HeardPart) => Promise<void>): Promise<Mixed> {
  const layerOf = (name: string): string => {
    const layer = settingsOf(settings, name)?.layer
    return layer && layers.includes(layer) ? layer : ''
  }
  const used = ['', ...layers].filter((l) => parts.some((p) => layerOf(p.name) === l))
  const raw = used.map(() => silence(length, sampleRate))
  for (const part of parts) {
    const gain = gainOf(settingsOf(settings, part.name))
    if (!(gain > 0)) continue
    const audio = await part.audio()
    const layer = layerOf(part.name)
    addInto(raw[used.indexOf(layer)]!, audio, gain)
    await onPart?.({ name: part.name, layer, gain, audio })
  }
  let stems = raw
  if (master) {
    // The master hears everything together; a layer is what it adds to those before it.
    stems = []
    let before: Stereo | null = null
    const sum = silence(length, sampleRate)
    for (const stem of raw) {
      addInto(sum, stem, 1)
      const now = await masterRound({ sampleRate, L: sum.L.slice(), R: sum.R.slice() }, place, master)
      const own: Stereo = before ? { sampleRate, L: now.L.map((v, i) => v - (before!.L[i] ?? 0)), R: now.R.map((v, i) => v - (before!.R[i] ?? 0)) } : now
      stems.push(own)
      before = now
    }
  }
  let mix = stems[0]!
  if (stems.length > 1) {
    mix = silence(Math.max(...stems.map((s) => s.L.length)), sampleRate)
    for (const stem of stems) addInto(mix, stem, 1)
  }
  return { stems: stems.map((audio, i) => ({ layer: used[i]!, audio })), mix, down: 0 }
}

/** Highest sample of a mix. */
export function peakOf({ L, R }: Stereo): number {
  let peak = 0
  for (const x of [L, R]) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!))
  return peak
}

/** Mixes that belong together (the takes and steps of one sound) turned down by one amount when one of them is over full scale: to 1 dB under it. */
export function keepUnder(mixes: Mixed[]): Mixed[] {
  const peak = Math.max(...mixes.map((m) => peakOf(m.mix)))
  if (peak <= 1) return mixes
  const gain = dbToGain(-1) / peak
  const down = -20 * Math.log10(gain)
  for (const { stems, mix } of mixes) {
    for (const audio of new Set([mix, ...stems.map((s) => s.audio)])) for (const x of new Set([audio.L, audio.R])) for (let i = 0; i < x.length; i++) x[i]! *= gain
  }
  return mixes.map((m) => ({ ...m, down }))
}

/** Whether both sides are the same, so one channel is enough. */
export function isMono({ L, R }: Stereo): boolean {
  if (L === R) return true
  for (let i = 0; i < L.length; i++) if (Math.abs(L[i]! - R[i]!) > 1e-5) return false
  return true
}

