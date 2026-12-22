/**
 * The pitch that sounds against the pitch that was written, note by note: the overtones a note should
 * have are looked for in the part that plays it, and how far off they lie is what an ear hears as out
 * of tune. Tells steady drift from what belongs to playing: vibrato, a slide into a note and layers
 * tuned apart come out where they are centred. Measurements only; what to make of them is up to
 * whoever reads them (./listen.ts). Built on each overtone's own place, so a loud foreign one does not
 * move the result, and a struck body whose overtones belong to no note says so (`sure`).
 */
import { framePower } from '../music/engine/analysis/fft'

/** A note as written, in seconds. */
export interface WrittenNote {
  time: number
  seconds: number
  midi: number
  velocity: number
}

export interface NotePitch {
  note: WrittenNote
  /** Cents above (or under) the written pitch, over the whole note; loud moments count more. */
  cents: number
  /** Where most of it lies: from and to, in cents. A vibrato has a wide span around its centre. */
  low: number
  high: number
  /** Share of the sound in that moment that is this note, 0..1. */
  share: number
  /** How far its overtones agree on one pitch, 0..1. Bells, plates and drums have little of it. */
  sure: number
}

const FINE = 16384
const USUAL = 8192
const SHORT = 4096
/** Cents around an overtone in which it is looked for. */
const REACH = 85
const OVERTONES = 12
const HIGHEST = 7000

export const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12)

/** How much more ears weigh a frequency than its power says, halfway to the A curve. */
function ear(hz: number): number {
  const f = hz * hz
  return (12194 ** 2 * f * f) / ((f + 20.6 ** 2) * Math.sqrt((f + 107.7 ** 2) * (f + 737.9 ** 2)) * (f + 12194 ** 2))
}

const rooms = new Map<number, { power: Float64Array; re: Float64Array; im: Float64Array }>()
const roomOf = (size: number) => {
  let room = rooms.get(size)
  if (!room) rooms.set(size, (room = { power: new Float64Array(size / 2 + 1), re: new Float64Array(size), im: new Float64Array(size) }))
  return room
}

interface Look {
  cents: number
  weight: number
  share: number
  sure: number
}

/** Cents within which overtones are one pitch. */
const AGREE = 14

/** The pitch near `midi` in one moment; `others`: notes that sound with it, whose overtones could be taken for its own. `shift` looks for a note that is not there, to know what chance finds. */
export function pitchAt(x: Float32Array, at: number, size: number, rate: number, midi: number, others: readonly number[], shift = 0, reach = REACH): Look | null {
  const { power, re, im } = roomOf(size)
  framePower(x, at, size, power, re, im)
  const bin = rate / size
  const base = hzOf(midi) * 2 ** (shift / 1200)
  let total = 0
  const top = Math.min(power.length - 2, Math.floor(HIGHEST / bin))
  for (let k = Math.ceil(60 / bin); k <= top; k++) total += power[k]! * ear(k * bin) ** 2
  if (!(total > 1e-9)) return null
  const seen: { h: number; cents: number; heard: number }[] = []
  for (let h = 1; h <= OVERTONES; h++) {
    const hz = base * h
    if (hz > HIGHEST) break
    const clear = Math.max(110, (1200 * Math.log2(1 + (2.5 * bin) / hz)))
    if (others.some((o) => { const f = hzOf(o); const n = Math.max(1, Math.round(hz / f)); return n <= 16 && Math.abs(1200 * Math.log2((f * n) / hz)) < clear })) continue
    const wide = Math.max(reach, 1200 * Math.log2(1 + (1.5 * bin) / hz))
    const from = Math.max(2, Math.floor((hz * 2 ** (-wide / 1200)) / bin))
    const to = Math.min(power.length - 3, Math.ceil((hz * 2 ** (wide / 1200)) / bin))
    let k = from
    for (let i = from; i <= to; i++) if (power[i]! > power[k]!) k = i
    if (!(power[k]! >= power[k - 1]! && power[k]! >= power[k + 1]!)) continue
    // Something that stands out, not the noise between.
    let around = 0
    const span = Math.max(6, Math.round((base * 0.45) / bin))
    let count = 0
    for (let i = Math.max(1, k - span); i <= Math.min(power.length - 1, k + span); i++) if (Math.abs(i - k) > 3) { around += power[i]!; count++ }
    if (power[k]! < 6 * (around / Math.max(1, count))) continue
    const [a, b, c] = [Math.log(power[k - 1]! + 1e-30), Math.log(power[k]! + 1e-30), Math.log(power[k + 1]! + 1e-30)]
    const bend = a - 2 * b + c
    const place = (k + (bend < 0 ? (0.5 * (a - c)) / bend : 0)) * bin
    const cents = 1200 * Math.log2(place / hz)
    if (Math.abs(cents) > wide) continue
    let mine = 0
    for (let i = k - 2; i <= k + 2; i++) mine += power[i]!
    seen.push({ h, cents, heard: mine * ear(place) ** 2 })
  }
  // A string or a pipe has its overtones in a row; one far up all alone (a bar's, a tine's) is no overtone of the note.
  const loudest = seen.reduce((most, o) => Math.max(most, o.heard), 0)
  const row = new Set(seen.filter((o) => o.heard > loudest * 0.0003).map((o) => o.h))
  const found = seen.filter((o) => o.h < 3 || row.has(o.h - 1) || row.has(o.h - 2) || row.has(o.h + 1)).map((o) => ({ cents: o.cents, weight: Math.sqrt(o.heard) / (o.h > 6 ? 2 : 1) }))
  const own = seen.reduce((s, o) => s + o.heard, 0)
  if (!found.length) return null
  // The middle one by weight: one overtone that is off (a bell's, a string's) does not move it.
  found.sort((a, b) => a.cents - b.cents)
  const all = found.reduce((s, f) => s + f.weight, 0)
  const half = all / 2
  let sum = 0
  const middle = found.find((f) => (sum += f.weight) >= half)!
  const agree = found.reduce((s, f) => s + (Math.abs(f.cents - middle.cents) <= AGREE ? f.weight : 0), 0)
  return { cents: middle.cents + shift, weight: Math.sqrt(own), share: Math.min(1, own / total), sure: agree / all }
}

/** The notes that sound at a moment, those that may still ring included. */
const soundingAt = (notes: readonly WrittenNote[], from: number, to: number): number[] => notes.filter((n) => n.time < to && n.time + n.seconds + 0.25 > from).map((n) => n.midi)

export function notePitch(x: Float32Array, rate: number, note: WrittenNote, all: readonly WrittenNote[], shift = 0, most = 24): NotePitch | null {
  const size = note.midi < 45 ? FINE : note.seconds < 0.22 ? SHORT : USUAL
  const long = size / rate
  if (note.seconds < 0.09) return null
  // From where it has begun to where it ends; what is shorter than a look is looked at once.
  const from = note.time + Math.min(0.025, note.seconds * 0.15)
  const last = Math.max(from, note.time + Math.min(note.seconds, 4) - long * 0.8)
  const count = Math.min(most, Math.floor((last - from) / (long / 2)) + 1)
  const looks: Look[] = []
  const others = soundingAt(all, note.time, note.time + note.seconds).filter((m) => Math.abs(m - note.midi) > 0.01)
  for (let i = 0; i < count; i++) {
    const at = count > 1 ? from + ((last - from) * i) / (count - 1) : from
    const look = pitchAt(x, Math.round(at * rate), size, rate, note.midi, others, shift)
    if (look) looks.push(look)
  }
  if (looks.length < count / 3 || !looks.length) return null
  const weights = looks.reduce((s, l) => s + l.weight, 0)
  const over = (of: (look: Look) => number): number => looks.reduce((s, l) => s + of(l) * l.weight, 0) / weights
  const sorted = looks.toSorted((a, b) => a.cents - b.cents)
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!.cents
  return { note, cents: over((l) => l.cents), low: at(0.1), high: at(0.9), share: over((l) => l.share), sure: over((l) => l.sure) }
}
