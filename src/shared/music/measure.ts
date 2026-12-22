/**
 * What there is to know about one track, whatever its volume: measured once and kept, so a change
 * of level, pan or mute needs no second look at its sound.
 */
import { framePower } from './engine/analysis/fft'
import { BlockMeter, KMeter } from './engine/analysis/loudness'
import { Leveled, type LevelSteps } from './engine/music/index'
import type { TrackAudio } from './engine/types'
import { listenTo, type Listened, type ListenWork } from '../program/listen'
import { bandPowers, MOMENT, momentStarts, type MixSection } from './mix'

export interface MeasureWork {
  kind: 'measure'
  /** The same key measures the same. */
  key: string
  audio: TrackAudio
  steps?: LevelSteps
  loop: boolean
  sections: MixSection[]
  /** Its notes, to find out whether its sound is at their pitch. */
  notes?: { time: number; dur: number; midi: number }[]
  /** Of a song made by a program: its name and the score, to hear whether it is in tune and what comes back (../program/listen.ts). */
  listen?: ListenWork & { name: string }
}

/** Powers are of the track as it is, before its volume. */
export interface TrackMeasure {
  samples: number
  /** Of the blocks its loudness is worked out from. */
  blocks: Float64Array
  mid: number
  side: number
  peak: number
  /** Sum of all squares, both sides averaged. */
  energy: number
  /** Loudness power of every section, and the power per band in moments of it (null: it is silent there). */
  sections: { power: number; moments: number[][] | null }[]
  /** Share of its sound that is at its written notes and their overtones beyond chance; null: not asked, or silent. */
  atNotes: number | null
  heard?: Listened
}

/** Samples looked at together: nothing here needs a copy of the whole track. */
const CHUNK = 4096

/** Some samples of a track from anywhere in it, with silence where it has none. */
function windowOf(track: Leveled, size: number): (at: number) => { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(size)
  const R = new Float32Array(size)
  return (at) => {
    L.fill(0)
    R.fill(0)
    const from = Math.min(size, Math.max(0, -at))
    const to = Math.max(from, Math.min(size, track.length - at))
    track.read(at + from, to - from, L.subarray(from, to), R.subarray(from, to))
    return { L, R }
  }
}

/** How much of the sound is at the written notes and their overtones. */
function shareAtNotes(track: Leveled, notes: NonNullable<MeasureWork['notes']>): number | null {
  const SIZE = 8192
  const { sampleRate } = track.audio
  const look = windowOf(track, SIZE)
  const power = new Float64Array(SIZE / 2 + 1)
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  const long = notes.filter((n) => Number.isFinite(n.midi) && n.dur > 0.1)
  const step = Math.max(1, Math.floor(long.length / 8))
  let own = 0
  let all = 0
  let chance = 0
  for (let i = 0; i < long.length; i += step) {
    const from = long[i]!.time + Math.min(0.05, long[i]!.dur / 4)
    const to = from + SIZE / sampleRate
    framePower(look(Math.round(from * sampleRate)).L, 0, SIZE, power, re, im)
    const bins = new Set<number>()
    for (const n of notes) {
      if (n.time > to || n.time + n.dur < from) continue
      const hz = 440 * 2 ** ((n.midi - 69) / 12)
      for (let h = 1; h <= 20 && h * hz < 12000; h++) for (let k = -2; k <= 2; k++) bins.add(Math.round((h * hz * SIZE) / sampleRate) + k)
    }
    const last = Math.floor((12000 * SIZE) / sampleRate)
    for (let k = 2; k < last; k++) {
      all += power[k]!
      if (bins.has(k)) own += power[k]!
    }
    chance += bins.size / last / Math.ceil(long.length / step)
  }
  return all > 0 ? (own / all - chance) / (1 - chance) : null
}

export function measureTrack({ audio, steps, loop, sections, notes, listen }: MeasureWork): TrackMeasure {
  const track = new Leveled(audio, 1, steps, loop)
  const { sampleRate } = audio
  const n = track.length
  const spans = sections.map(({ start, end }) => ({ from: Math.max(0, Math.round(start * sampleRate)), to: Math.min(n, Math.round(end * sampleRate)), total: 0 }))
  const meter = new KMeter(sampleRate)
  const blocks = new BlockMeter(n, sampleRate)
  const power = new Float64Array(CHUNK)
  const left = new Float32Array(CHUNK)
  const right = new Float32Array(CHUNK)
  let mid = 0
  let side = 0
  let peak = 0
  let energy = 0
  for (let at = 0; at < n; at += CHUNK) {
    const count = Math.min(CHUNK, n - at)
    const L = left.subarray(0, count)
    const R = right.subarray(0, count)
    if (!track.read(at, count, L, R)) {
      L.fill(0)
      R.fill(0)
    }
    const k = power.subarray(0, count)
    meter.measure(L, R, k)
    blocks.add(k)
    for (const span of spans) for (let i = Math.max(0, span.from - at), stop = Math.min(count, span.to - at); i < stop; i++) span.total += k[i]!
    for (let i = 0; i < count; i++) {
      const l = L[i]!
      const r = R[i]!
      const m = (l + r) / 2
      const s = (l - r) / 2
      mid += m * m
      side += s * s
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      energy += (l * l + r * r) / 2
    }
  }
  // The sides count too: a hard-panned instrument is not half as loud.
  const wide = side > mid * 0.02
  const look = windowOf(track, MOMENT)
  const moment = (at: number): number[] => {
    const { L, R } = look(at)
    return bandPowers(wide ? [L, R] : [L.map((l, i) => (l + R[i]!) / 2)], sampleRate)
  }
  return {
    samples: n,
    blocks: blocks.blocks(),
    mid,
    side,
    peak,
    energy,
    sections: spans.map(({ from, to, total }) => {
      const mean = to > from ? total / (to - from) : 0
      return { power: mean, moments: mean > 0 ? momentStarts(from, to).map(moment) : null }
    }),
    atNotes: notes ? shareAtNotes(track, notes) : null,
    ...(listen ? { heard: listenTo(audio, listen.name, listen) } : {}),
  }
}
