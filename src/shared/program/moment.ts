/**
 * A moment of a song or sound a person points at on the Sounds page: what to call it, which parts
 * and notes sound there, and the changes that belong to that moment alone (a part's `moments`, a
 * line's `fixes`).
 */
import type { SoundPart } from './format'
import { nameInFix, placeAt, type NoteFix, type TracedNote } from './score'

/** Seconds. */
export interface Moment {
  from: number
  to: number
}

export interface MomentTimes {
  /** Seconds of a bar, 0 without a tempo. */
  bar: number
  beatsPerBar: number
  sections: readonly { name: string; start: number; end: number }[]
}

/** How loud every part is over time. */
export interface Levels {
  seconds: number
  /** Seconds between two values. */
  step: number
  parts: { name: string; db: number[] }[]
}

const round = (x: number, to: number): number => Math.round(x / to) * to
const tidy = (x: number): number => Math.round(x * 1000) / 1000
const beatText = (beat: number): string => String(Math.round(beat * 100) / 100)

/** "Bar 12", "Bars 12 to 14", "Bar 12, beat 3 to 4", or in seconds. */
export function momentName({ from, to }: Moment, { bar, beatsPerBar }: MomentTimes): string {
  if (!bar) return `${from.toFixed(1)} to ${to.toFixed(1)} s`
  const song = { beat: bar / beatsPerBar, beatsPerBar }
  const [a, b] = [placeAt(from, song), placeAt(to, song)]
  if (a.beat === 1 && b.beat === 1) return b.bar - a.bar <= 1 ? `Bar ${a.bar}` : `Bars ${a.bar} to ${b.bar - 1}`
  const end = b.beat === 1 && b.bar === a.bar + 1 ? beatsPerBar + 1 : b.bar === a.bar ? b.beat : null
  if (end !== null) return end - a.beat <= 1.001 ? `Bar ${a.bar}, beat ${beatText(a.beat)}` : `Bar ${a.bar}, beats ${beatText(a.beat)} to ${beatText(end)}`
  return `Bar ${a.bar}, beat ${beatText(a.beat)} to bar ${b.bar}, beat ${beatText(b.beat)}`
}

export const sectionAt = ({ from, to }: Moment, { sections }: MomentTimes): string | null => sections.find((s) => (from + to) / 2 >= s.start && (from + to) / 2 < s.end)?.name ?? null

/** A stretch someone dragged: in order, on the beat where there is one, never too short to hear. */
export function snapped(a: number, b: number, { bar, beatsPerBar }: MomentTimes, seconds: number, free = false): Moment {
  const grid = bar && !free ? bar / beatsPerBar / 2 : 0
  let [from, to] = a < b ? [a, b] : [b, a]
  if (grid) [from, to] = [round(from, grid), round(to, grid)]
  const least = grid || Math.min(0.1, seconds)
  from = Math.max(0, Math.min(from, seconds - least))
  to = Math.min(seconds, Math.max(to, from + least))
  return { from: tidy(from), to: tidy(to) }
}

/** What was just heard at `position`: the bar it was in, or the one before when that has only begun. Without a tempo the last two seconds. */
export function justHeard(position: number, { bar }: MomentTimes, seconds: number): Moment {
  if (!bar) return { from: tidy(Math.max(0, position - 2)), to: tidy(Math.min(seconds, Math.max(position, Math.min(seconds, 0.5)))) }
  const from = Math.max(0, Math.floor((position - bar * 0.35) / bar)) * bar
  return { from: tidy(from), to: tidy(Math.min(seconds, from + bar)) }
}

export interface PartThere {
  name: string
  /** Average level in the moment, dB; `under`: how far under the loudest part there. */
  db: number
  under: number
}
/** Quieter than this under the loudest is not heard there. */
const HEARD = 36

/** The parts that sound in a moment, loudest first. */
export function partsAt({ parts, step }: Levels, { from, to }: Moment): PartThere[] {
  const [a, b] = [Math.floor(from / step), Math.max(Math.floor(from / step) + 1, Math.ceil(to / step))]
  const there = parts.map(({ name, db }) => {
    const part = db.slice(a, b)
    return { name, db: Math.round(10 * Math.log10(part.reduce((s, v) => s + 10 ** (v / 10), 0) / Math.max(1, part.length) + 1e-12)) }
  })
  const most = Math.max(-200, ...there.map((p) => p.db))
  return there.filter((p) => p.db > -70 && most - p.db <= HEARD).map((p) => ({ ...p, under: most - p.db })).toSorted((x, y) => x.under - y.under)
}

export const soundsIn = ({ note }: TracedNote, { from, to }: Moment): boolean => note.time < to - 0.01 && note.time + Math.max(0.05, note.duration) > from + 0.01

// --- changes at that moment -------------------------------------------------------

const inFile = (seconds: number, bar: number): number => tidy(bar ? seconds / bar + 1 : seconds)

const NEAR = 0.002
type PartMoments = NonNullable<SoundPart['moments']>

/** dB the person set for a part in exactly this moment (0: nothing). */
export function gainThere(moments: SoundPart['moments'], { from, to }: Moment, bar: number): number {
  const [a, b] = [inFile(from, bar), inFile(to, bar)]
  return moments?.find((m) => Math.abs(m.from - a) < NEAR && Math.abs(m.to - b) < NEAR)?.gain ?? 0
}

/** A part's `moments` with this one at `gain` dB; at 0 it goes. Null: none are left. */
export function withGain(moments: SoundPart['moments'], { from, to }: Moment, gain: number, bar: number): PartMoments | null {
  const [a, b] = [inFile(from, bar), inFile(to, bar)]
  const rest = (moments ?? []).filter((m) => Math.abs(m.from - a) >= NEAR || Math.abs(m.to - b) >= NEAR)
  const all = gain ? [...rest, { from: a, to: b, gain }].toSorted((x, y) => x.from - y.from) : rest
  return all.length ? all : null
}

/** A line's `fixes` with this note at another written pitch (MIDI), left out (null), or as written again (undefined). Null: none are left. */
export function withFix(fixes: readonly NoteFix[] | undefined, traced: TracedNote, to: number | null | undefined, song: { beat: number; beatsPerBar: number; transpose: number }): NoteFix[] | null {
  const n = nameInFix(traced.written, song.transpose)
  const rest = (fixes ?? []).filter((_, i) => i !== traced.fix)
  const all = to === undefined || to === n ? rest : [...rest, { ...placeAt(traced.written.time, song), n, to }].toSorted((a, b) => a.bar - b.bar || a.beat - b.beat)
  return all.length ? all : null
}
