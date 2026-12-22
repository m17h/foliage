/**
 * Plays a recorded guitar the way a player does. Chords are strummed, down on the beat and up after
 * it; a string that is struck again, or a hand that leaves the chord, stops the old sound; and the
 * word a note carries is heard: palm mutes, dead strings, slides, bends, hammered and pulled notes.
 * Doubled parts are played twice with other takes and other small faults, one for each side.
 * What comes out is the dry signal of the guitar's own jack: the amplifier comes after it, so all
 * strings distort together.
 */
import type { RecordedInstrument } from '../../spec/schema'
import type { RenderContext } from '../../types'
import type { RecordedNote, Recording } from '../../../recorded'
import { Accum, velocityGain } from '../buffer'
import type { TimedNote } from '../groove'
import { darken, sinc, SINC_PHASES, SINC_TAPS, softTone, type Source } from './recorded'

const RATE = 48000
/** Notes this close together (seconds) are one stroke. */
const STROKE = 0.018
/** Seconds between two strings of a stroke. */
const STRING_GAP = 0.0055

export type Touch = 'open' | 'mute' | 'dead' | 'slide' | 'bend' | 'legato' | 'vibrato'

/** The word a note carries, as the hand understands it; the direction of a stroke can stand beside it ("mute-up"). */
export function touchOf(how: string | undefined): { touch: Touch; stroke: 'up' | 'down' | null } {
  const words = (how ?? '').toLowerCase().split(/[^a-z]+/)
  const has = (...list: string[]): boolean => list.some((w) => words.includes(w))
  const touch: Touch = has('mute', 'muted', 'palm', 'pm', 'chug') ? 'mute'
    : has('dead', 'x', 'scratch', 'ghost') ? 'dead'
      : has('slide', 'gliss') ? 'slide'
        : has('bend') ? 'bend'
          : has('hammer', 'pull', 'legato', 'tap') ? 'legato'
            : has('vibrato', 'vib') ? 'vibrato' : 'open'
  return { touch, stroke: has('up') ? 'up' : has('down') ? 'down' : null }
}

/** One string from the moment it is struck: other pitches on it (slides, hammered notes) belong to it. */
interface Voice {
  note: TimedNote
  touch: Touch
  /** Seconds. */
  time: number
  end: number
  /** The same string or hand is needed again: a quick stop. */
  cut: boolean
  /** Pitches it goes to, with the seconds that takes. */
  moves: { time: number; midi: number; glide: number; push: number }[]
  /** Pitch it starts from (a bend, a slide into the note). */
  from?: { midi: number; hold: number; glide: number }
}

function voicesOf(notes: readonly TimedNote[], tempo: number): Voice[] {
  const sorted = [...notes].sort((a, b) => a.time - b.time || a.midi - b.midi)
  const strokes: TimedNote[][] = []
  for (const n of sorted) {
    const last = strokes.at(-1)
    if (last && n.time - last[0]!.time < STROKE) last.push(n)
    else strokes.push([n])
  }
  const voices: Voice[] = []
  let ringing: Voice[] = []
  strokes.forEach((stroke) => {
    stroke.sort((a, b) => a.midi - b.midi)
    const first = stroke[0]!
    const { touch, stroke: way } = touchOf(first.how)
    ringing = ringing.filter((v) => v.end > first.time - 0.2)
    const latest = ringing.at(-1)
    const before = latest && !ringing.some((v) => v !== latest && Math.abs(v.time - latest.time) < STROKE + 0.03) ? latest : undefined
    const touching = before && first.time - before.end < 0.07
    // Slides and hammered notes go on from the string that already sounds.
    if (stroke.length === 1 && touching && (touch === 'legato' || touch === 'slide') && Math.abs((before.moves.at(-1)?.midi ?? before.note.midi) - first.midi) <= 12) {
      const jump = Math.abs((before.moves.at(-1)?.midi ?? before.note.midi) - first.midi)
      before.moves.push(touch === 'slide' ? { time: first.time - 0.05, midi: first.midi, glide: 0.035 + jump * 0.011, push: 0.35 } : { time: first.time, midi: first.midi, glide: 0.006, push: 0.7 })
      before.end = first.time + first.dur
      return
    }
    // Eighths go down, the ones between them up.
    const sixteenth = Math.round(first.time / (60 / tempo / 4))
    const up = way ? way === 'up' : stroke.length > 1 ? sixteenth % 4 === 3 || sixteenth % 4 === 1 : false
    const order = up ? [...stroke].reverse() : stroke
    const gap = stroke.length > 1 ? Math.min(STRING_GAP * (touch === 'dead' || touch === 'mute' ? 0.6 : 1), 0.03 / stroke.length) : 0
    // A new chord takes the hand off the old one; a single note only takes its own string.
    const pitchNow = (v: Voice): number => v.moves.at(-1)?.midi ?? v.note.midi
    ringing.forEach((v, i) => {
      if (v.end <= first.time) return
      if (stroke.length >= 3 || i <= ringing.length + stroke.length - 7 || stroke.some((n) => Math.abs(n.midi - pitchNow(v)) < 2.5)) {
        v.end = first.time + 0.004
        v.cut = true
      }
    })
    const struck = order.map((note, i): Voice => {
      const how = stroke.length > 1 && note.how ? touchOf(note.how).touch : touch
      const voice: Voice = { note, touch: how, time: note.time + i * gap, end: note.time + note.dur, cut: false, moves: [] }
      const previous = before?.moves.at(-1)?.midi ?? before?.note.midi
      if (how === 'bend') {
        const by = previous !== undefined && touching && note.midi - previous > 0.5 && note.midi - previous <= 3 ? note.midi - previous : 2
        voice.from = { midi: note.midi - by, hold: Math.min(0.07, note.dur * 0.15), glide: Math.min(0.17, note.dur * 0.4) }
      } else if (how === 'slide') voice.from = { midi: note.midi - 3, hold: 0.012, glide: 0.075 }
      return voice
    })
    // Up strokes hardly reach the low strings.
    if (up && struck.length > 4) struck.pop()
    voices.push(...struck)
    ringing = [...ringing.filter((v) => !v.cut), ...struck]
  })
  return voices
}

/** The recording for a note: near in pitch, near in loudness, and not the take that was heard last. */
class Takes {
  private readonly notes: { midi: number; layers: { level: number; zones: RecordedNote[] }[] }[]
  private readonly turn = new Map<number, number>()

  constructor(set: Recording, private readonly offset: number) {
    const byNote = new Map<number, RecordedNote[]>()
    for (const z of set.zones) byNote.set(Math.round(z.note!), [...(byNote.get(Math.round(z.note!)) ?? []), z])
    this.notes = [...byNote].map(([midi, zones]) => ({ midi, layers: [...new Set(zones.map((z) => z.level))].map((level) => ({ level, zones: zones.filter((z) => z.level === level) })) }))
  }

  pick(midi: number, velocity: number): RecordedNote {
    let best = this.notes[0]!
    for (const n of this.notes) if (Math.abs(n.midi - midi) < Math.abs(best.midi - midi)) best = n
    let layer = best.layers[0]!
    for (const l of best.layers) if (Math.abs(l.level - velocity) < Math.abs(layer.level - velocity)) layer = l
    const turn = this.turn.get(best.midi) ?? this.offset
    this.turn.set(best.midi, turn + 1)
    return layer.zones[turn % layer.zones.length]!
  }
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))

/** Reads a recorded note along a pitch that moves. `semitones(t)` is worked out every 16 samples. */
function read(set: Recording, zone: RecordedNote, from: number, count: number, semitones: (t: number) => number): Float32Array {
  const out = new Float32Array(count)
  const table = sinc()
  const scale = zone.gain / 32768
  const input = set.left
  const first = zone.at - SINC_TAPS / 2 + 1
  const last = zone.length - 2
  let x = from * RATE
  let ratio = 2 ** ((semitones(0) - zone.note!) / 12)
  for (let i = 0; i < count; i++) {
    const step = i & 15
    if (step === 0) ratio = 2 ** ((semitones(i / RATE) - zone.note!) / 12)
    if (x >= last) break
    const whole = Math.floor(x)
    const row = Math.round((x - whole) * SINC_PHASES) * SINC_TAPS
    const at = first + whole
    let sum = 0
    for (let k = 0; k < SINC_TAPS; k++) sum += (input[at + k] ?? 0) * table[row + k]!
    out[i] = sum * scale
    x += ratio
  }
  return out
}

/** The side of a hand on the strings by the bridge: the pick is heard, then the highs go first and the low thump stays. */
function palm(x: Float32Array, hz: number, velocity: number): void {
  // Harder strokes press less: the note opens up a little.
  const open = 0.75 + velocity * 0.5
  const lows = 0.052 * open * Math.min(1.4, Math.max(0.55, (110 / hz) ** 0.35))
  let a = 0
  let b = 0
  let c = 0
  let d = 0
  const split = 1 - Math.exp((-2 * Math.PI * Math.max(180, hz * 2.2)) / RATE)
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE
    const cut = Math.max(hz * 6, 5600 * Math.exp(-t / (0.034 * open)))
    const k = 1 - Math.exp((-2 * Math.PI * cut) / RATE)
    a += (x[i]! - a) * k
    b += (a - b) * k
    c += (b - c) * split
    d += (c - d) * split
    const body = d * 0.95 * Math.exp(-t / lows)
    const rest = (b - d) * Math.exp(-t / (lows * 0.6))
    x[i] = body + rest
  }
}

/** Strings that are only touched: a scratch with a hint of a note. */
function dead(x: Float32Array): void {
  let low = 0
  let high = 0
  const up = 1 - Math.exp((-2 * Math.PI * 260) / RATE)
  const down = 1 - Math.exp((-2 * Math.PI * 3400) / RATE)
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE
    low += (x[i]! - low) * up
    high += (x[i]! - low * 0.8 - high) * down
    x[i] = high * 1.5 * Math.exp(-t / 0.018)
  }
}

export function renderFretted(inst: RecordedInstrument, sources: readonly Source[], notes: readonly TimedNote[], ctx: RenderContext, label: string, capacity: number): Accum {
  const out = new Accum(RATE, capacity)
  const { set } = sources[0]!
  const rng = ctx.rng.fork(`fretted:${label}`)
  const loudness = inst.velocity?.amp ?? 0.6
  const tone = inst.velocity?.brightness ?? 0.4
  const release = inst.release ?? 0.07
  const sing = inst.vibrato ?? 0
  const voices = voicesOf(notes, ctx.tempo)
  const hands = inst.doubled ? 2 : 1
  for (let hand = 0; hand < hands; hand++) {
    const takes = new Takes(set, hand * 2)
    voices.forEach((v, index) => {
      const chance = rng.fork(hand * 100_003 + index)
      const { note, touch } = v
      // The second time is never quite the same: a few thousandths of a second, a few hundredths of a tone.
      const late = hand ? chance.range(-0.006, 0.012) : chance.range(0, 0.003)
      const off = chance.range(-0.035, 0.035) + (hand ? 0.025 : 0)
      const zone = takes.pick(v.from?.midi ?? note.midi, note.velocity)
      const time = Math.max(0, v.time + late)
      const gate = touch === 'dead' ? 0.12 : Math.max(0.05, v.end - v.time)
      const fade = v.cut ? 0.012 : touch === 'mute' ? 0.03 : release
      const count = Math.round((gate + fade) * RATE)
      const singing = touch === 'vibrato' ? Math.max(0.7, sing) : sing
      const rate = 5.1 + chance.range(-0.25, 0.35)
      const last = v.moves.at(-1)
      const settled = (last ? last.time - v.time + last.glide : (v.from ? v.from.hold + v.from.glide : 0)) + (touch === 'vibrato' ? 0.12 : 0.32)
      const wide = touch === 'mute' || touch === 'dead' ? 0 : singing * 0.42
      // A string that is struck starts a little sharp.
      const sharp = 0.09 * note.velocity + (touch === 'mute' ? 0.12 : 0)
      const pitch = (t: number): number => {
        let at = note.midi
        if (v.from) at = v.from.midi + (note.midi - v.from.midi) * smooth((t - v.from.hold) / v.from.glide)
        for (const m of v.moves) at += (m.midi - at) * smooth((t - (m.time - v.time)) / m.glide)
        at += off + sharp * Math.exp(-t / 0.035)
        // Fingers can only push a string up.
        if (wide && gate > 0.45 && t > settled) at += wide * Math.min(1, (t - settled) / 0.45) * (0.5 - 0.5 * Math.cos(2 * Math.PI * rate * (t - settled)))
        return at
      }
      const x = read(set, zone, 0, count, pitch)
      const hz = 440 * 2 ** ((note.midi - 69) / 12)
      const dark = softTone(note.velocity, zone.level, tone, hz)
      if (dark) darken(x, dark)
      if (touch === 'mute') palm(x, hz, note.velocity)
      else if (touch === 'dead') dead(x)
      // A finger that lands on the string brings some of its energy back.
      for (const m of v.moves) {
        const start = Math.max(0, Math.round((m.time - v.time) * RATE))
        for (let i = start; i < count; i++) {
          const t = (i - start) / RATE
          x[i] = x[i]! * (1 + m.push * smooth(t / 0.004) * Math.exp(-t / 0.5))
        }
      }
      const until = Math.round(gate * RATE)
      const level = velocityGain(note.velocity, loudness)
      const inTo = 24
      for (let i = 0; i < count; i++) {
        let g = level
        if (i < inTo) g *= i / inTo
        if (i > until) g *= Math.exp((-5 * (i - until)) / (count - until)) * (1 - (i - until) / (count - until))
        x[i] = x[i]! * g
      }
      const audio = { sampleRate: RATE, L: x, R: x }
      out.add(audio, Math.round(time * RATE), hands === 1 || hand === 0 ? 1 : 0, hands === 1 || hand === 1 ? 1 : 0)
    })
  }
  return out
}
