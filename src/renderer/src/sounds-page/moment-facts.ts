/** What is known about a moment of a sound: its bars and sections, how loud every part is there, the notes. For the page and for a tag of it. */
import { useEffect } from 'react'
import { create } from 'zustand'
import { isSongRef } from '@shared/music/rendered'
import { validateSong } from '@shared/music/format'
import { anyAudioKey, isRendered } from '@shared/program/any'
import { isProgram, type SoundPart } from '@shared/program/format'
import { gainThere, momentName, partsAt, sectionAt, soundsIn, type Levels, type Moment, type MomentTimes } from '@shared/program/moment'
import { spell } from '@shared/program/notes'
import { placeAt, type HeardNote, type ScoreSong, type TracedNote } from '@shared/program/score'
import { songTimes, tracedScore, validateProgramSong, type ProgramSong, type ScoreLine } from '@shared/program/song'
import { useSongs } from '@/music/service'
import { loadSongCode } from '@/music/song-code'
import { songWorker } from '@/music/worker-client'
import { projectStore } from '@/store/project'
import { soloOf } from './moments'
import { soundName } from './names'
import { soundDocument } from './store'

export interface TracedLine {
  name: string
  line: ScoreLine
  notes: TracedNote[]
}
export interface MomentPlace extends MomentTimes {
  /** The song when its notes and parts can be changed at a moment. */
  program: ProgramSong | null
  lines: TracedLine[]
}

/** Bars, sections and notes of a sound as its file has them now. */
export function placeOf(ref: string, doc: Record<string, unknown> | null): MomentPlace {
  const none: MomentPlace = { bar: 0, beatsPerBar: 0, sections: [], program: null, lines: [] }
  if (!doc || !isSongRef(ref)) return none
  if (isProgram(doc)) {
    const read = validateProgramSong(doc)
    if (!read.ok) return none
    const { bar, beatsPerBar, sections } = songTimes(read.doc)
    return { bar, beatsPerBar, sections, program: read.doc, lines: read.doc.tempo ? tracedScore(read.doc) : [] }
  }
  const read = validateSong(doc)
  const render = useSongs.getState().songs[ref]?.render
  if (!read.ok || !render || !('song' in render)) return none
  const [beats, unit] = read.doc.timeSignature ?? [4, 4]
  return { ...none, bar: render.barSeconds, beatsPerBar: (beats * 4) / unit, sections: render.sections }
}

export const scoreSongOf = ({ program, bar, beatsPerBar, sections }: MomentPlace): ScoreSong => ({ beat: beatsPerBar ? bar / beatsPerBar : 0, beatsPerBar, sections, transpose: program?.transpose ?? 0 })

/** "D5", "kick"; in flats where its line is written with some. */
export const noteName = (note: HeardNote, { line }: TracedLine): string => (note.midi === null ? note.piece || 'hit' : spell(note.midi, JSON.stringify(line.parts)))
export const placeText = (note: HeardNote, song: ScoreSong): string => {
  const { bar, beat } = placeAt(note.time, song)
  return `bar ${bar}, beat ${Math.round(beat * 100) / 100}`
}

/** What the person set for a part in a file. */
export const partSet = (doc: Record<string, unknown> | null, name: string): { set: SoundPart | undefined; index: number } => {
  const parts = Array.isArray(doc?.parts) ? (doc.parts as SoundPart[]) : []
  const index = parts.findIndex((p) => p?.name?.toLowerCase() === name.toLowerCase())
  return { set: parts[index], index }
}

// --- how loud every part is --------------------------------------------------------------------

interface LevelsOf {
  key: string
  levels: Levels | null
}
const useLevelStore = create<{ of: Record<string, LevelsOf> }>(() => ({ of: {} }))
const working = new Map<string, Promise<Levels | null>>()
projectStore.subscribe((state, before) => {
  if (state.project?.path !== before.project?.path) useLevelStore.setState({ of: {} })
})

/** The levels of every part over time, measured once per version of the sound. Null: it has no parts to tell apart. */
export async function levelsOf(ref: string): Promise<Levels | null> {
  const written = soundDocument(ref)
  if (!written || !isRendered(ref, written)) return null
  const doc = await loadSongCode(written)
  const key = anyAudioKey(ref, doc)
  const known = useLevelStore.getState().of[ref]
  if (known?.key === key) return known.levels
  const id = `${ref} ${key}`
  const job = working.get(id) ?? songWorker.run({ kind: 'levels', path: ref, song: doc }).then(({ levels }) => levels, () => null).finally(() => working.delete(id))
  working.set(id, job)
  const levels = await job
  useLevelStore.setState((s) => ({ of: { ...s.of, [ref]: { key, levels: levels ?? s.of[ref]?.levels ?? null } } }))
  return levels
}

/** undefined: being measured. While a change is measured, what was there before. */
export function useLevels(ref: string, wanted: boolean, version: unknown): Levels | null | undefined {
  const known = useLevelStore((s) => s.of[ref])
  useEffect(() => {
    if (wanted) void levelsOf(ref)
  }, [ref, wanted, version])
  return known?.levels
}

// --- for the AI ----------------------------------------------------------------------------------

const MOST_NOTES = 12

export interface MomentRef extends Record<string, unknown> {
  sound: string
  from: number
  to: number
  part?: string
  /** A note of it in words: "D5 of bells at bar 3, beat 2". */
  note?: string
}

/** What to call it in a message. */
export function momentLabel({ sound, from, to, part }: MomentRef): string {
  return `${soundName(sound)}, ${momentName({ from, to }, placeOf(sound, soundDocument(sound))).replace(/^B/, 'b')}${part ? `, ${part}` : ''}`
}

export function momentFacts(ref: MomentRef): Record<string, unknown> {
  const { sound, from, to, part, note } = ref
  const doc = soundDocument(sound)
  const place = placeOf(sound, doc)
  const moment: Moment = { from, to }
  const song = scoreSongOf(place)
  const levels = useLevelStore.getState().of[sound]?.levels
  const seconds = useSongs.getState().songs[sound]?.render?.seconds
  const there = levels ? partsAt(levels, moment) : []
  const notes = place.lines.flatMap((line) => {
    const { name } = line
    const here = line.notes.filter((n) => n.state === 'plays' && soundsIn(n, moment))
    if (!here.length) return []
    const text = here.slice(0, MOST_NOTES).map((n) => `${noteName(n.note, line)} at ${placeText(n.note, song)}`)
    return [[name, `${text.join('; ')}${here.length > MOST_NOTES ? ` and ${here.length - MOST_NOTES} more` : ''}`] as const]
  })
  const set = there.flatMap(({ name }) => {
    const gain = gainThere(partSet(doc, name).set?.moments, moment, place.bar)
    return gain ? [`${name}: ${gain} dB`] : []
  })
  const alone = soloOf(sound)
  const kind = isSongRef(sound) ? 'song' : 'sound'
  return {
    is: `a moment of a ${kind} of the game the user points at: what they say is about what is heard there${doc && isRendered(sound, doc) ? ` (change the ${kind} with compose_song)` : ''}`,
    name: momentLabel(ref),
    file: sound,
    ...(typeof doc?.code === 'string' ? { code: doc.code } : {}),
    seconds: `${from.toFixed(2)} to ${to.toFixed(2)}${seconds ? ` of ${seconds.toFixed(1)}` : ''}`,
    ...(place.bar ? { when: momentName(moment, place) } : {}),
    ...(sectionAt(moment, place) ? { section: sectionAt(moment, place) } : {}),
    ...(part ? { partTheyMean: part } : {}),
    ...(note ? { noteTheyMean: note } : {}),
    ...(alone.length ? { heardAlone: alone } : {}),
    ...(there.length ? { partsHeardThere: there.map((p) => (p.under ? `${p.name}, ${p.under} dB under the loudest` : `${p.name}, the loudest`)) } : {}),
    ...(notes.length ? { notesThere: Object.fromEntries(notes) } : {}),
    ...(set.length ? { turnedByTheUserThere: set } : {}),
  }
}
