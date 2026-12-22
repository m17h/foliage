/**
 * Plays recorded instruments (../../../recorded.ts): the nearest recorded note is tuned to the one
 * wanted, softer notes are darker, held notes go round their loop, slurred ones run into each other,
 * and several players can share a line. Every pitch is resampled once per track.
 */
import { recording, type RecordedNote, type Recording } from '../../../recorded'
import type { RecordedInstrument } from '../../spec/schema'
import type { RenderContext } from '../../types'
import { Accum, panGains, velocityGain } from '../buffer'
import type { TimedNote } from '../groove'

const RATE = 48000
const TAPS = 12
const PHASES = 2048
export { TAPS as SINC_TAPS, PHASES as SINC_PHASES }
let kernel: Float32Array | undefined

/** Windowed-sinc weights for every fraction of a sample. */
export function sinc(): Float32Array {
  if (kernel) return kernel
  kernel = new Float32Array((PHASES + 1) * TAPS)
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0
    for (let k = 0; k < TAPS; k++) {
      const d = p / PHASES - (k - TAPS / 2 + 1)
      const x = Math.PI * d
      const w = 0.42 + 0.5 * Math.cos((2 * x) / TAPS) + 0.08 * Math.cos((4 * x) / TAPS)
      kernel[p * TAPS + k] = (d === 0 ? 1 : Math.sin(x) / x) * w
      sum += kernel[p * TAPS + k]!
    }
    for (let k = 0; k < TAPS; k++) kernel[p * TAPS + k]! /= sum
  }
  return kernel
}

/** A recorded note at another pitch, worked out as far as it is needed. */
export class Tuned {
  L: Float32Array = new Float32Array(0)
  R: Float32Array
  /** Samples worked out so far. */
  length = 0
  readonly mono: boolean

  constructor(
    private readonly from: Pick<Recording, 'left' | 'right'>,
    readonly zone: RecordedNote,
    /** Input samples per output sample. */
    private readonly ratio: number,
  ) {
    this.mono = from.left === from.right
    this.R = this.L
  }

  /** At least `wanted` samples, or all there are. */
  upTo(wanted: number): number {
    const { zone, ratio } = this
    const n = zone.loop ? wanted : Math.min(wanted, Math.floor((zone.length - 2) / ratio))
    if (n <= this.length) return n
    if (n > this.L.length) {
      const grow = (a: Float32Array): Float32Array => {
        const b = new Float32Array(Math.ceil(n * 1.3))
        b.set(a)
        return b
      }
      const L = grow(this.L)
      this.R = this.mono ? L : grow(this.R)
      this.L = L
    }
    this.fill(this.from.left, this.L, n)
    if (!this.mono) this.fill(this.from.right, this.R, n)
    this.length = n
    return n
  }

  private fill(input: Int16Array, out: Float32Array, n: number): void {
    const { zone, ratio } = this
    const table = sinc()
    const scale = zone.gain / 32768
    const first = zone.at - TAPS / 2 + 1
    const [start, end] = zone.loop ?? [0, 0]
    const round = end - start
    for (let i = this.length; i < n; i++) {
      let x = i * ratio
      if (round && x >= end) x = start + ((x - start) % round)
      const whole = Math.floor(x)
      const row = Math.round((x - whole) * PHASES) * TAPS
      const at = first + whole
      let sum = 0
      for (let k = 0; k < TAPS; k++) sum += (input[at + k] ?? 0) * table[row + k]!
      out[i] = sum * scale
    }
  }
}

/** Two gentle low-pass poles, in place. */
export function darken(x: Float32Array, freq: number): void {
  const a = 1 - Math.exp((-2 * Math.PI * freq) / RATE)
  let p = 0
  let q = 0
  for (let i = 0; i < x.length; i++) {
    p += a * (x[i]! - p)
    q += a * (p - q)
    x[i] = q
  }
}

/** How dark a note played at `velocity` is when it was recorded at `level`: a low-pass in Hz, or none. */
export function softTone(velocity: number, level: number, amount: number, pitch: number): number | null {
  const softer = level - velocity
  if (softer <= 0.04 || amount <= 0) return null
  const freq = Math.max(pitch * 3, 16000 * 2 ** (-softer * amount * 5))
  return freq < 14000 ? freq : null
}

export interface Source {
  name: string
  set: Recording
  from: number
  to: number
}

/** The recordings an instrument plays, or null when one of them is not loaded. */
export function recordedSources(inst: RecordedInstrument): Source[] | null {
  const parts = typeof inst.recording === 'string' ? [{ name: inst.recording }] : inst.recording
  const out: Source[] = []
  for (const part of parts as { name: string; from?: number; to?: number }[]) {
    const set = recording(part.name)
    if (!set) return null
    out.push({ name: part.name, set, from: part.from ?? -Infinity, to: part.to ?? Infinity })
  }
  return out
}

/** The recorded notes nearest to `midi` at the loudness nearest to `velocity`, nearest first; one per note, `take` picks among repeats. */
function nearest(set: Recording, midi: number, velocity: number, take: number): RecordedNote[] {
  const byNote = new Map<number, RecordedNote[]>()
  for (const zone of set.zones) {
    const key = Math.round(zone.note!)
    byNote.set(key, [...(byNote.get(key) ?? []), zone])
  }
  return [...byNote.values()]
    .map((zones) => {
      const gap = Math.min(...zones.map((z) => Math.abs(z.level - velocity)))
      const fit = zones.filter((z) => Math.abs(z.level - velocity) < gap + 0.01)
      return fit[take % fit.length]!
    })
    .sort((a, b) => Math.abs(a.note! - midi) - Math.abs(b.note! - midi) || b.note! - a.note!)
}

interface Phrased extends TimedNote {
  /** Runs on from the note before it. */
  slurred: boolean
  /** Seconds after which the next note takes over (a slur), or the same string is struck again. */
  handover?: number
}

/** Finds which notes of a line are slurred: single notes that touch, no accent, at most three in a row. */
function phrase(notes: readonly TimedNote[], legato: boolean, held: boolean): Phrased[] {
  const out: Phrased[] = notes.map((n) => ({ ...n, slurred: false }))
  const last = new Map<number, Phrased>()
  let run = 0
  out.forEach((n, i) => {
    const before = out[i - 1]
    const after = out[i + 1]
    const end = before ? before.time + before.dur : -1
    const alone = (!after || after.time - n.time > 0.04) && (!before || n.time - before.time > 0.04)
    const step = before ? Math.abs(before.midi - n.midi) : 0
    if (legato && before && alone && Math.abs(end - n.time) < 0.06 && step > 0.5 && step <= 7.5 && n.velocity < before.velocity + 0.1 && run < 3 && before.dur > 0.09) {
      n.slurred = true
      before.handover = n.time - before.time
      run++
    } else run = 0
    // The same key or string again: the old sound stops.
    const same = last.get(n.midi)
    if (same && !held && n.time - same.time > 0.02) same.handover = n.time - same.time
    last.set(n.midi, n)
  })
  return out
}

export function renderRecorded(inst: RecordedInstrument, sources: Source[], notes: readonly TimedNote[], ctx: RenderContext, label: string, capacity: number): Accum {
  const out = new Accum(RATE, capacity)
  const rng = ctx.rng.fork(`recorded:${label}`)
  const held = sources.some((s) => s.set.held)
  const players = Math.max(1, Math.min(8, Math.round(inst.players ?? 1)))
  const loudness = inst.velocity?.amp ?? 0.75
  const tone = inst.velocity?.brightness ?? 0.5
  const release = inst.release ?? (held ? 0.2 : 0.3)
  const swell = held ? (inst.swell ?? 0.6) : 0
  const tuned = new Map<string, Tuned>()
  const takes = new Map<number, number>()
  const width = players > 1 ? (inst.width ?? 0.5) : 0

  phrase(notes, inst.legato ?? false, held).forEach((n, index) => {
    const source = sources.find((s) => n.midi >= s.from && n.midi <= s.to) ?? sources.at(-1)!
    const take = takes.get(n.midi) ?? 0
    takes.set(n.midi, take + 1)
    const near = nearest(source.set, n.midi, n.velocity, take)
    const pitch = 440 * 2 ** ((n.midi - 69) / 12)
    const level = velocityGain(n.velocity, loudness) / Math.sqrt(players)
    const random = rng.fork(index)
    for (let player = 0; player < players; player++) {
      // Each player has their own recording as long as one is near enough in pitch.
      const other = near[player]
      const zone = other && Math.abs(other.note! - n.midi) <= 5.5 ? other : near[0]!
      const cents = player === 0 ? 0 : (player % 2 ? 1 : -1) * (3 + player * 2)
      const key = `${source.name}|${zone.at}|${(n.midi + cents / 100).toFixed(2)}`
      let voice = tuned.get(key)
      if (!voice) tuned.set(key, (voice = new Tuned(source.set, zone, 2 ** ((n.midi + cents / 100 - zone.note!) / 12))))

      const attack = zone.attack ?? 0
      // Quick notes on slow-speaking instruments start further into the sound.
      let skip = held ? Math.max(0, attack - Math.max(0.025, n.dur * 0.35)) : 0
      let fadeIn = skip > 0 ? 0.012 : 0
      if (n.slurred) {
        skip = attack + 0.1
        fadeIn = 0.045
      }
      // The rest of a slow start happens before the beat, as players do.
      let time = n.time - Math.min(0.07, Math.max(0, attack - skip) * 0.5) - (n.slurred ? 0.015 : 0)
      if (player > 0) time += random.range(-0.004, 0.022)
      if (time < 0) {
        skip -= time
        fadeIn = Math.max(fadeIn, 0.006)
        time = 0
      }

      const ends = n.handover ?? n.dur
      const gate = inst.ring && n.handover === undefined ? 60 : Math.max(held ? 0.07 : 0.09, ends)
      const fade = n.handover !== undefined ? (held ? 0.07 : 0.09) : release
      const from = Math.round(skip * RATE)
      const most = Math.round((gate + fade) * RATE)
      const have = voice.upTo(from + most)
      const count = Math.min(most, have - from)
      if (count <= 0) continue
      const L = voice.L.slice(from, from + count)
      const R = voice.mono ? L : voice.R.slice(from, from + count)
      const dark = softTone(n.velocity, zone.level, tone, pitch)
      if (dark) {
        darken(L, dark)
        if (R !== L) darken(R, dark)
      }
      const inTo = Math.round(fadeIn * RATE)
      const outFrom = Math.round(gate * RATE)
      const shape = swell && gate > 0.5 && gate < 30 ? swell * Math.min(1, (gate - 0.5) / 0.7) : 0
      for (let i = 0; i < count; i++) {
        let g = 1
        if (i < inTo) g = Math.sin((i / inTo) * (Math.PI / 2))
        if (shape) {
          const x = Math.min(1, i / outFrom)
          g *= 1 - shape * (0.22 - 0.3 * Math.sin(Math.PI * Math.min(1, x * 0.85 + 0.07)) ** 1.5)
        }
        if (i > outFrom) g *= Math.exp((-6 * (i - outFrom)) / (count - outFrom)) * (1 - (i - outFrom) / (count - outFrom))
        L[i]! *= g
        if (R !== L) R[i]! *= g
      }
      const place = players > 1 ? ((player / (players - 1)) * 2 - 1) * width * (player % 2 ? 1 : -1) : 0
      const [l, r] = panGains(place)
      out.add({ sampleRate: RATE, L, R }, Math.round(time * RATE), level * l, level * r)
    }
  })
  return out
}

/** The recorded hits of one drum; `pick` gives the one for a velocity, taking turns among equals. */
export class RecordedPiece {
  private turn = 0
  private readonly sounds = new Map<RecordedNote, Tuned>()

  constructor(
    private readonly set: Recording,
    private readonly zones: RecordedNote[],
    private readonly ratio: number,
  ) {}

  static of(where: string, pitch: number): RecordedPiece | null {
    const [name = '', piece] = where.split('/')
    const set = recording(name)
    const zones = set?.zones.filter((z) => z.piece === piece)
    return set && zones?.length ? new RecordedPiece(set, zones, 2 ** (pitch / 12)) : null
  }

  pick(velocity: number): { L: Float32Array; R: Float32Array; level: number } {
    const gap = Math.min(...this.zones.map((z) => Math.abs(z.level - velocity)))
    const fit = this.zones.filter((z) => Math.abs(z.level - velocity) < gap + 0.01)
    const zone = fit[this.turn++ % fit.length]!
    let sound = this.sounds.get(zone)
    if (!sound) this.sounds.set(zone, (sound = new Tuned(this.set, zone, this.ratio)))
    const n = sound.upTo(Infinity)
    return { L: sound.L.subarray(0, n), R: sound.R.subarray(0, n), level: zone.level }
  }
}
