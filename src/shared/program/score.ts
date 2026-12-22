/**
 * What a person changed about the notes of a line without rewriting them: how often it comes
 * (`often`), and single notes at one moment of the song (`fixes`). Both stay on the line when the AI
 * writes its notes anew, and the program gets the notes with them done.
 */
import type { ProgramJob } from './job'

export type HeardNote = NonNullable<ProgramJob['score']>[string][number]

/** One note at one moment: another pitch, or left out. */
export interface NoteFix {
  bar: number
  beat: number
  /** The pitch as it is written (MIDI, before the song's `transpose`) or the drum's name. */
  n: number | string
  /** Null: left out. */
  to: number | null
}

interface Beats {
  beat: number
  beatsPerBar: number
}

/** Beats a fix may lie beside its note: a swung or loosened one is still it. */
const NEAR = 0.13

export const beatOf = (time: number, { beat }: Beats): number => time / beat
/** Bar and beat of a time, from 1, as a fix and a person say it. */
export function placeAt(time: number, song: Beats): { bar: number; beat: number } {
  const beats = Math.round(beatOf(time, song) * 1000) / 1000
  const bar = Math.floor(beats / song.beatsPerBar + 1e-6)
  return { bar: bar + 1, beat: Math.round((beats - bar * song.beatsPerBar + 1) * 1000) / 1000 }
}

export const nameInFix = (note: HeardNote, transpose: number): number | string => (note.midi === null ? note.piece : Math.round((note.midi - transpose) * 100) / 100)
const isSame = (a: number | string, b: number | string): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.3 : String(a).toLowerCase() === String(b).toLowerCase())

/** The note a fix speaks of, or -1: the AI may have written the line anew since. */
export function noteOfFix(notes: readonly HeardNote[], fix: NoteFix, song: Beats, transpose: number): number {
  const at = (fix.bar - 1) * song.beatsPerBar + fix.beat - 1
  let best = -1
  let gap = NEAR
  notes.forEach((n, i) => {
    const off = Math.abs(beatOf(n.time, song) - at)
    if (off < gap && isSame(nameInFix(n, transpose), fix.n)) [best, gap] = [i, off]
  })
  return best
}

export interface Coming {
  /** Seconds. */
  from: number
  to: number
  /** Places in the notes. */
  notes: number[]
  velocity: number
}

/**
 * The times a line is heard: notes close together are one time, as an ear counts them ("the laugh in
 * bar 12"). A line that hardly pauses is counted hit by hit.
 */
export function comings(notes: readonly HeardNote[], beat: number): Coming[] {
  const order = notes.map((_, i) => i).sort((a, b) => notes[a]!.time - notes[b]!.time)
  const grouped = (apart: (n: HeardNote, last: Coming) => boolean): Coming[] => {
    const out: Coming[] = []
    for (const i of order) {
      const n = notes[i]!
      const last = out.at(-1)
      if (!last || apart(n, last)) out.push({ from: n.time, to: n.time + n.duration, notes: [i], velocity: n.velocity })
      else {
        last.notes.push(i)
        last.to = Math.max(last.to, n.time + n.duration)
        last.velocity = Math.max(last.velocity, n.velocity)
      }
    }
    return out
  }
  const phrases = grouped((n, last) => n.time - last.to > beat * 0.75 && n.time - notes[last.notes.at(-1)!]!.time > beat)
  const hits = grouped((n, last) => n.time - last.from > 0.03)
  return phrases.length >= 4 || phrases.length > hits.length / 3 ? phrases : hits
}

/**
 * Which times stay when a line comes less often: the first, the first of every section, then those
 * that are strong, long and far from one that stays already. Turning it down further only takes more away.
 */
export function kept(times: readonly Coming[], often: number, starts: readonly number[] = []): Set<number> {
  const count = Math.max(1, Math.min(times.length, Math.round(times.length * often)))
  if (count === times.length) return new Set(times.keys())
  const strongest = Math.max(...times.map((t) => t.velocity), 0.01)
  const longest = Math.max(...times.map((t) => t.to - t.from), 0.01)
  const opens = new Set(starts.map((s) => times.findIndex((t) => t.from >= s - 0.05)))
  const weight = times.map((t, i) => 0.3 + (t.velocity / strongest) + 0.3 * ((t.to - t.from) / longest) + (opens.has(i) ? 0.8 : 0))
  const out = new Set([0])
  const gap = times.map((t) => t.from - times[0]!.from)
  while (out.size < count) {
    let best = -1
    for (let i = 0; i < times.length; i++) if (!out.has(i) && (best < 0 || gap[i]! * weight[i]! > gap[best]! * weight[best]!)) best = i
    out.add(best)
    times.forEach((t, i) => (gap[i] = Math.min(gap[i]!, Math.abs(t.from - times[best]!.from))))
  }
  return out
}

export interface LineChanges {
  often?: number | undefined
  fixes?: readonly NoteFix[] | undefined
}

/** Beats, sections and transposition of the song the notes are in. */
export type ScoreSong = Beats & { sections: readonly { start: number }[]; transpose: number }

/** A note of a line and what became of it. */
export interface TracedNote {
  /** As the program plays it, or would. */
  note: HeardNote
  /** As the line has it. */
  written: HeardNote
  /** `out`: left out by a fix. `less`: gone because the line comes less often. */
  state: 'plays' | 'out' | 'less'
  /** The place in `fixes` of the one that changed it, or -1. */
  fix: number
}

export function traceNotes(notes: readonly HeardNote[], { often = 1, fixes = [] }: LineChanges, song: ScoreSong): TracedNote[] {
  const out = notes.map((note): TracedNote => ({ note, written: note, state: 'plays', fix: -1 }))
  fixes.forEach((fix, k) => {
    const traced = out[noteOfFix(notes, fix, song, song.transpose)]
    if (!traced) return
    traced.fix = k
    traced.state = fix.to === null ? 'out' : 'plays'
    traced.note = fix.to === null ? traced.written : { ...traced.written, midi: fix.to + song.transpose }
  })
  if (often < 1) {
    const times = comings(notes, song.beat)
    const stay = kept(times, often, song.sections.map((s) => s.start))
    times.forEach((t, i) => { if (!stay.has(i)) for (const n of t.notes) out[n]!.state = 'less' })
  }
  return out
}

/** The notes as the program plays them: those written, with what the person changed about them. */
export const withChanges = (notes: HeardNote[], changes: LineChanges, song: ScoreSong): HeardNote[] =>
  (changes.often ?? 1) >= 1 && !changes.fixes?.length ? notes : traceNotes(notes, changes, song).flatMap((t) => (t.state === 'plays' ? [t.note] : []))
