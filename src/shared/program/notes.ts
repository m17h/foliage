/**
 * Notes of a score as a person moves them on the Sounds page: read from a part as it is written, and
 * written back so that everything else in it (spaces, bar lines, strengths) stays as it was.
 */
import type { SongPart } from '../music/format'
import { inKey, type Key } from '../music/engine/music/theory'
import { parseNoteName } from '../music/engine/spec/notes'

export interface RollNote {
  /** Its place in the part, for the changes below. */
  id: string
  /** Beats from the start of the part. */
  at: number
  beats: number
  midi: number
  velocity: number
}
/** A pause of a melody, where a note can go. */
export type RollRest = Pick<RollNote, 'id' | 'at' | 'beats'>
export interface Roll {
  beats: number
  notes: RollNote[]
  rests: RollRest[]
}

const REST = /^(?:r|rest|-|_|\.)$/i
const beatsOf = (text: string | undefined): number => {
  if (!text) return 1
  const [a, b] = text.split('/').map(Number)
  const beats = b === undefined ? a! : a! / b
  return Number.isFinite(beats) && beats > 0 ? beats : 1
}
const midiOf = (name: string | number): number => (typeof name === 'number' ? name : /^-?\d+(?:\.\d+)?$/.test(name) ? Number(name) : (parseNoteName(name) ?? NaN))

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
/** A note's name; in flats when `like` (the notes around it) has some. */
export function spell(midi: number, like = ''): string {
  const n = Math.round(midi)
  return `${(/\b[A-G]b/.test(like) ? FLATS : SHARPS)[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`
}

/** The notes of a part with pitches; null for drums, chords and steps, which are changed in other ways. */
export function rollOf(part: SongPart): Roll | null {
  const notes: RollNote[] = []
  const rests: RollRest[] = []
  let at = 0
  if (part.kind === 'notes') {
    for (const [i, n] of part.notes.entries()) {
      const midi = midiOf(n.n)
      const beats = n.d ?? 1
      at = Math.max(at, n.t + beats)
      if (Number.isFinite(midi)) notes.push({ id: String(i), at: n.t, beats, midi, velocity: n.v ?? 0.8 })
    }
  } else if (part.kind === 'melody') {
    for (const [i, token] of (part.notes.match(/\S+/g) ?? []).entries()) {
      if (token === '|') continue
      const [pitch = '', length, velocity] = token.split(':')
      const beats = beatsOf(length)
      if (REST.test(pitch)) rests.push({ id: String(i), at, beats })
      else {
        for (const [k, name] of pitch.split('+').entries()) {
          const midi = midiOf(name)
          if (Number.isFinite(midi)) notes.push({ id: `${i}.${k}`, at, beats, midi, velocity: velocity ? Number(velocity) : 0.8 })
        }
      }
      at += beats
    }
  } else return null
  return notes.length || rests.length ? { beats: at, notes, rests } : null
}

/** The part's `notes` with another pitch for one of them; `midi` null takes it out (a melody then pauses there). For a pause: a note in it. */
export function withNote(part: SongPart, id: string, midi: number | null): unknown {
  if (part.kind === 'notes') {
    const index = Number(id)
    const like = part.notes.map((n) => n.n).join(' ')
    return midi === null ? part.notes.filter((_, i) => i !== index) : part.notes.map((n, i) => (i === index ? { ...n, n: typeof n.n === 'number' ? Math.round(midi) : spell(midi, like) } : n))
  }
  if (part.kind !== 'melody') return undefined
  const [index, k] = id.split('.').map(Number)
  let i = -1
  return part.notes.replace(/\S+/g, (token) => {
    if (++i !== index) return token
    const [pitch = '', ...rest] = token.split(':')
    if (k === undefined) return midi === null ? token : [spell(midi, part.notes), ...rest].join(':')
    const names = pitch.split('+')
    if (midi === null) names.splice(k, 1)
    else names[k] = spell(midi, part.notes)
    return names.length ? [names.join('+'), ...rest].join(':') : ['r', ...rest.slice(0, 1)].join(':')
  })
}

/** The next pitch up or down; within the key when there is one. */
export function nextPitch(midi: number, steps: number, key: Key | undefined): number {
  let at = Math.round(midi)
  const way = Math.sign(steps)
  for (let left = Math.abs(steps); left > 0; left--) do at += way; while (key && !inKey(at, key))
  return Math.min(127, Math.max(0, at))
}

/** The steps of one row of a drum pattern: whether each is played. */
export const stepsOf = (row: string): boolean[] => [...row.replace(/[|\s]/g, '')].map((c) => !/[.\-_=]/.test(c))

/** A row with one step switched on or off; its bar lines and strengths stay. */
export function withStep(row: string, step: number, on: boolean): string {
  let i = -1
  return row.replace(/[^|\s]/g, (c) => (++i === step ? (on ? 'x' : '.') : c))
}

/** What of a file's own settings the code goes by, told from its text: setting by hand what the code ignores would only break it. */
export function followedBy(code: readonly string[], hasScore: boolean): { tempo: boolean; sections: boolean; key: boolean } {
  const all = code.join('\n')
  const song = /\bsong\b/.test(all)
  const tempo = hasScore || song || /\b(?:at|each)\s*\(/.test(all)
  return { tempo, sections: hasScore || (song && /\bsections?\b/.test(all)), key: hasScore || /\btranspose\b/.test(all) }
}
