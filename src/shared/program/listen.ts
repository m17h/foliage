/**
 * What an ear notices about a part and someone who cannot hear does not: whether it is at the
 * pitches written for it, and which of its sounds come back, how often and how alike. Measured once
 * per part (`listenTo`, a piece of ../music/work.ts), said in a few lines (`remarks`) and only where
 * there is something to say. None of it is a fault: an odd pitch or a sound that keeps coming back
 * may be the point of the song. So whatever belongs to playing stays unsaid: vibrato, bends and
 * slides, layers tuned apart around the note, instruments with a scale of their own.
 */
import type { TrackAudio } from '../music/engine/types'
import { spectrogram } from '../sound/analysis'
import { notePitch, type NotePitch, type WrittenNote } from './tuning'
import { comings, type HeardNote } from './score'
import { spell } from './notes'

/** A line of the score as a part may play it. */
export interface ListenLine {
  name: string
  notes: HeardNote[]
}

export interface ListenWork {
  lines: ListenLine[]
  /** Seconds of a beat, 0 without a tempo. */
  beat: number
}

export interface Returning {
  /** How it is played or which drum it is, when the line has several; '' otherwise. */
  how: string
  /** Seconds at which it comes. */
  times: number[]
  /** How long it is, seconds (the middle one). */
  seconds: number
  /** How different it is from one time to the next in what is heard: dB on average over time and pitch. */
  apart: number
}

export interface Listened {
  /** The line of the score it plays, if it plays one. */
  line: string | null
  pitches: Pick<NotePitch, 'cents' | 'low' | 'high' | 'share' | 'sure'>[]
  /** Of the same notes. */
  notes: { time: number; seconds: number; midi: number; how: string }[]
  returning: Returning[]
}

/** Notes looked at per line: the longest say most. */
const MOST_NOTES = 120
/** Notes that tell whether a line is played by a part. */
const TRIED = 10
/** Most of a sound this long is what makes it known again. */
const PATCH_SECONDS = 0.7
const PATCHES = 10

const middle = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted.length ? sorted[sorted.length >> 1]! : 0
}
const some = <T>(list: readonly T[], count: number): T[] => (list.length <= count ? [...list] : Array.from({ length: count }, (_, i) => list[Math.floor((i * list.length) / count)]!))

const written = (notes: readonly HeardNote[]): (WrittenNote & { how: string })[] => notes.flatMap((n) => (n.midi === null ? [] : [{ time: n.time, seconds: n.duration, midi: n.midi, velocity: n.velocity, how: n.how || n.piece }]))

/** The line a part plays: the one of its name, or whose notes are clearly in it. */
function lineOf(x: Float32Array, rate: number, name: string, lines: readonly ListenLine[]): ListenLine | null {
  const same = lines.find((l) => l.name.toLowerCase() === name.toLowerCase())
  if (same) return same
  let best: ListenLine | null = null
  let most = 0.3
  for (const line of lines) {
    const all = written(line.notes).filter((n) => n.seconds >= 0.12)
    const tried = some(all, TRIED)
    if (tried.length < 4) continue
    const share = (shift: number): number => tried.reduce((s, n) => s + (notePitch(x, rate, n, all, shift, 2)?.share ?? 0), 0) / tried.length
    const own = share(0)
    if (own > most && own > share(50) * 1.6) [best, most] = [line, own]
  }
  return best
}

/** Loudness by time and pitch, coarse enough that another roll of the same noise looks the same, whatever its level. */
function patch(x: Float32Array, rate: number, at: number, seconds: number): Float64Array {
  const from = Math.max(0, Math.round(at * rate))
  const { db } = spectrogram([x.subarray(from, Math.min(x.length, from + Math.round(seconds * rate)))], rate, COLS * 2, ROWS)
  const out = new Float64Array(COLS * ROWS)
  let top = -200
  for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
    const at = row * COLS * 2 + col * 2
    const v = 10 * Math.log10((10 ** (db[at]! / 10) + 10 ** (db[at + 1]! / 10)) / 2 + 1e-15)
    out[row * COLS + col] = v
    top = Math.max(top, v)
  }
  return out.map((v) => Math.max(v - top, FLOOR))
}
const COLS = 6
const ROWS = 24
const FLOOR = -40
/** How different two sounds are; the same one a few notes higher or lower is still it. */
function apart(a: Float64Array, b: Float64Array): number {
  let least = Infinity
  for (let shift = -3; shift <= 3; shift++) {
    let sum = 0
    let count = 0
    for (let row = Math.max(0, -shift); row < Math.min(ROWS, ROWS - shift); row++) for (let col = 0; col < COLS; col++) {
      const [p, q] = [a[row * COLS + col]!, b[(row + shift) * COLS + col]!]
      if (p <= FLOOR && q <= FLOOR) continue
      sum += Math.abs(p - q)
      count++
    }
    if (count) least = Math.min(least, sum / count + Math.abs(shift) * 0.4)
  }
  return least === Infinity ? 0 : least
}

/** Stretches with sound in a part nobody wrote notes for; none when it hardly stops. */
function stretches(x: Float32Array, rate: number): { from: number; to: number }[] {
  const hop = Math.round(rate / 100)
  const levels = Float64Array.from({ length: Math.floor(x.length / hop) }, (_, k) => {
    let sum = 0
    for (let i = k * hop; i < (k + 1) * hop; i += 2) sum += x[i]! * x[i]!
    return sum
  })
  const loud = levels.reduce((m, v) => Math.max(m, v), 0)
  const out: { from: number; to: number }[] = []
  let quiet = 1e9
  for (let k = 0; k < levels.length; k++) {
    // Heard from 18 dB under its loudest on; over when 26 dB under for a quarter of a second.
    if (levels[k]! > loud * 0.016 && quiet > 25) out.push({ from: k / 100, to: k / 100 })
    if (levels[k]! > loud * 0.0025) {
      quiet = 0
      if (out.length) out.at(-1)!.to = (k + 1) / 100
    } else quiet++
  }
  return out.reduce((s, o) => s + o.to - o.from, 0) < (x.length / rate) * 0.6 ? out : []
}

export function listenTo(audio: TrackAudio, name: string, { lines, beat }: ListenWork): Listened {
  const { L, R, sampleRate: rate } = audio
  const scale = 'scale' in audio ? audio.scale : 1
  const x = Float32Array.from(L as Float32Array, (v, i) => (v + R[i]!) * 0.5 * scale)
  const line = lineOf(x, rate, name, lines)
  const all = line ? written(line.notes) : []
  const long = all.filter((n) => n.seconds >= 0.12)
  const looked = some(long, MOST_NOTES).flatMap((note) => {
    const pitch = notePitch(x, rate, note, all, 0, 6)
    return pitch ? [{ note, pitch }] : []
  })
  const groups = new Map<string, { from: number; to: number }[]>()
  if (line) {
    const kinds = new Map<string, HeardNote[]>()
    for (const n of line.notes) {
      const kind = n.how || n.piece
      kinds.set(kind, [...(kinds.get(kind) ?? []), n])
    }
    for (const [kind, notes] of kinds) groups.set(kinds.size > 1 ? kind : '', comings(notes, beat || 0.5))
  } else groups.set('', stretches(x, rate))
  const returning = [...groups].flatMap(([how, times]): Returning[] => {
    if (times.length < 4) return []
    const seconds = middle(times.map((t) => t.to - t.from))
    const patches = some(times, PATCHES).map((t) => patch(x, rate, t.from, Math.max(0.12, Math.min(PATCH_SECONDS, seconds + 0.1))))
    const gaps = patches.flatMap((a, i) => patches.slice(i + 1).map((b) => apart(a, b)))
    return [{ how, times: times.map((t) => t.from), seconds, apart: Math.round(middle(gaps) * 10) / 10 }]
  })
  return {
    line: line?.name ?? null,
    pitches: looked.map(({ pitch: { cents, low, high, share, sure } }) => ({ cents, low, high, share, sure })),
    notes: looked.map(({ note }) => ({ time: note.time, seconds: note.seconds, midi: note.midi, how: note.how })),
    returning,
  }
}

// --- in words ---------------------------------------------------------------------

export interface HeardIn {
  name: string
  listened: Listened
  /** How far under the whole it is at a time, LU (0: it is all there is). */
  under(time: number): number
}

/** Notes that are meant to move. */
const BENT = /bend|slide|gliss|scoop|fall|blue|wah|vib|drop|doit/i
/** Pieces of a drum kit, which come back by nature. */
const KIT = /kick|snare|hat|ride|crash|tom|clap|cymbal|rim|shaker|tamb|conga|bongo/i

/** A steady drift smaller than this passes for playing; a single note may be further off. */
const DRIFT = 14
const OFF = 24

interface Place {
  bar: number
  /** Seconds of the whole. */
  seconds: number
}
const barsOf = (times: readonly number[], { bar }: Place): string => {
  if (!bar) return times.slice(0, 6).map((t) => `${t.toFixed(1)} s`).join(', ') + (times.length > 6 ? ' and more' : '')
  const bars = [...new Set(times.map((t) => Math.floor(t / bar + 0.02) + 1))].toSorted((a, b) => a - b)
  return `bar${bars.length > 1 ? 's' : ''} ${bars.slice(0, 8).join(', ')}${bars.length > 8 ? ' and more' : ''}`
}
const wayOf = (cents: number): string => `${Math.abs(Math.round(cents))} cents ${cents < 0 ? 'under' : 'over'}`

/** Parts that sound beside their notes, or a few notes of theirs that do. */
export function driftRemarks(parts: readonly HeardIn[], place: Place): string[] {
  const out: { weight: number; text: string }[] = []
  for (const { name, listened, under } of parts) {
    const heard = listened.notes.flatMap((n, i) => {
      const p = listened.pitches[i]!
      return p.share >= 0.2 && p.sure >= 0.5 && !BENT.test(n.how) && under(n.time + Math.min(0.2, n.seconds / 2)) < 18 ? [{ ...n, ...p }] : []
    })
    if (heard.length < 4) continue
    const cents = heard.map((h) => h.cents)
    const centre = middle(cents)
    const near = (to: number, by: number): number => cents.filter((c) => Math.abs(c - to) <= by).length / cents.length
    if (Math.abs(centre) >= DRIFT && near(centre, 10) >= 0.6) {
      out.push({ weight: Math.abs(centre) * 3, text: `"${name}" sounds ${wayOf(centre)} its notes throughout (${heard.length} notes measured).` })
      continue
    }
    // One way of playing that is off while the others are not.
    const hows = [...new Set(heard.map((h) => h.how))].flatMap((how) => {
      const own = heard.filter((h) => h.how === how)
      const off = middle(own.map((h) => h.cents))
      return own.length >= 5 && own.length < heard.length && Math.abs(off) >= DRIFT && own.filter((h) => Math.abs(h.cents - off) <= 13).length >= own.length * 0.55 ? [{ how, off, times: own.map((h) => h.time) }] : []
    })
    if (hows.length) {
      out.push({ weight: Math.abs(hows[0]!.off) * 2, text: `"${name}": its ${hows[0]!.how ? `"${hows[0]!.how}"` : 'plain'} notes sound ${wayOf(hows[0]!.off)} what is written (${barsOf(hows[0]!.times, place)}).` })
      continue
    }
    // Only where the rest is in tune: scales of their own are nobody's slip.
    if (near(0, 12) < 0.55) continue
    const steady = heard.filter((h) => Math.abs(h.cents) >= OFF && h.high - h.low < 30 && h.seconds >= 0.18)
    const pitches = [...new Set(steady.map((h) => Math.round(h.midi)))].flatMap((midi) => {
      const here = steady.filter((h) => Math.round(h.midi) === midi)
      const every = heard.filter((h) => Math.round(h.midi) === midi)
      return here.length >= every.length * 0.6 ? [{ midi, cents: middle(here.map((h) => h.cents)), times: here.map((h) => h.time), long: Math.max(...here.map((h) => h.seconds)) }] : []
    }).filter((p) => p.times.length > 1 || p.long > 0.8)
    if (!pitches.length) continue
    pitches.sort((a, b) => b.times.length * Math.abs(b.cents) - a.times.length * Math.abs(a.cents))
    out.push({ weight: Math.abs(pitches[0]!.cents) * Math.min(3, pitches[0]!.times.length), text: `"${name}" is in tune but for ${pitches.slice(0, 3).map((p) => `${spell(p.midi)} (${wayOf(p.cents)}, ${barsOf(p.times, place)})`).join(', ')}${pitches.length > 3 ? ` and ${pitches.length - 3} more` : ''}.` })
  }
  return out.toSorted((a, b) => b.weight - a.weight).slice(0, 4).map((o) => o.text)
}

/** Sounds this alike are one sound that comes again. */
const ALIKE = 4

/** The sounds that stand out and keep coming back the same. What comes in every bar and more is the groove. */
export function returnRemarks(parts: readonly HeardIn[], place: Place): string[] {
  const minutes = place.seconds / 60
  const out = parts.flatMap(({ name, listened, under }) => listened.returning.flatMap((r) => {
    const count = r.times.length
    const every = place.seconds / count
    const stands = middle(r.times.map((t) => under(t + Math.min(0.1, r.seconds / 3))))
    if (count < 6 || count / Math.max(1, minutes) < 4 || every < (place.bar ? place.bar * 0.9 : 2) || r.seconds > every * 0.7 || stands > 6 || r.apart > (r.seconds > 1.2 ? ALIKE - 1 : ALIKE) || KIT.test(r.how)) return []
    return [{ weight: count / (1 + stands) / (1 + r.apart), text: `${r.how ? `"${r.how}" of "${name}"` : `"${name}"`} ${count} times (${barsOf(r.times, place)}), ${r.apart < 2.5 ? 'the same each time' : 'much alike each time'}` }]
  })).toSorted((a, b) => b.weight - a.weight)
  return out.length ? [`Sounds that stand out and come back: ${out.slice(0, 3).map((o) => o.text).join('; ')}.`] : []
}
