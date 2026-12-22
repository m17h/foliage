/**
 * Songs made by a program: a `*.song.json` with `code` (or parts that are audio files) instead of
 * tracks. The file is the frame: length or tempo and sections, what the person can turn, the level
 * of each part, and, when the music is written as notes, its `score`, which the program reads with
 * the person's edits in it. Songs with `tracks` are ../music/format.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { codeJobs } from '../music/code/jobs'
import type { CodeSong } from '../music/code/play'
import { songLength } from '../music/compile'
import { issueLines, MAX_SONG_SECONDS, parseSong, partSections, SONG_FORMAT, SONG_VERSION, SongLayerSchema, SongPartSchema, SongSectionSchema, unknownFields, validateSong, type SongDoc, type SongParseResult, type SongPart } from '../music/format'
import { parseKey } from '../music/engine/music/theory'
import { CodeFileSchema, HandSchema, isProgram, PROGRAM_LIMITS, programProblems, ScriptFileSchema, SoundPartSchema, SoundSlidersSchema, TuningSchema } from './format'
import type { ProgramJob } from './job'
import { traceNotes, withChanges, type HeardNote, type ScoreSong, type TracedNote } from './score'

const label = z.string().trim().min(1).max(60)

/** Notes for one line of the music: the program plays them as `audio.score.<name>`. */
export const ScoreLineSchema = z.object({
  name: label,
  mute: z.boolean().optional(),
  /** Semitones. */
  transpose: z.number().min(-48).max(48).optional(),
  /** Share of the times it comes that are heard, 0..1: the first, the strong ones and those far apart stay. */
  often: z.number().min(0).max(1).optional(),
  /** Single notes at one moment of the song changed (`to`: MIDI) or left out (`to`: null), whatever the parts repeat. `n` is the written pitch in MIDI or the drum's name. */
  fixes: z.array(z.strictObject({ bar: z.number().min(1), beat: z.number().min(1), n: z.union([z.number(), z.string().max(60)]), to: z.number().min(0).max(127).nullable() })).max(500).optional(),
  parts: z.array(SongPartSchema).max(200),
})
export type ScoreLine = z.infer<typeof ScoreLineSchema>

const SectionSchema = SongSectionSchema.partial({ bars: true }).extend({
  /** Instead of bars, for music without a tempo. */
  seconds: z.number().positive().max(MAX_SONG_SECONDS).optional(),
})

export const ProgramSongSchema = z.object({
  format: formatField(SONG_FORMAT),
  version: z.literal(SONG_VERSION).default(SONG_VERSION),
  name: z.string().max(80).default(''),
  description: z.string().max(600).optional(),
  code: CodeFileSchema.optional(),
  script: ScriptFileSchema.optional(),
  /** Seconds. Not needed with a tempo and bars or sections. */
  length: z.number().min(0.1).max(MAX_SONG_SECONDS).optional(),
  loop: z.boolean().default(true),
  /** Seconds that play once before the part that goes round. */
  intro: z.number().min(0).max(MAX_SONG_SECONDS).optional(),
  /** The section the loop goes back to, instead of `intro`. */
  loopFrom: label.optional(),
  volume: z.number().min(0).max(1).default(0.8),
  tempo: z.number().min(20).max(400).optional(),
  key: z.string().max(40).optional(),
  transpose: z.number().int().min(-24).max(24).optional(),
  timeSignature: z.tuple([z.number().int().min(1).max(16), z.number().int().min(1).max(16)]).optional(),
  swing: z.number().min(0).max(1).optional(),
  humanize: z.object({ timing: z.number().min(0).max(60).optional(), velocity: z.number().min(0).max(1).optional() }).optional(),
  bars: z.number().int().min(1).max(512).optional(),
  sections: z.array(SectionSchema).min(1).max(48).optional(),
  order: z.array(label).min(1).max(64).optional(),
  layers: z.array(SongLayerSchema).max(6).optional(),
  score: z.array(ScoreLineSchema).max(64).optional(),
  sliders: SoundSlidersSchema.optional(),
  parts: z.array(SoundPartSchema).max(PROGRAM_LIMITS.parts).optional(),
  seed: z.number().int().optional(),
  tuning: TuningSchema.optional(),
  hand: HandSchema.optional(),
})
export type ProgramSong = z.infer<typeof ProgramSongSchema>
export type ProgramSongResult = { ok: true; doc: ProgramSong; warnings: string[] } | { ok: false; error: string }

const listed = (names: Iterable<string>): string => [...names].map((n) => `"${n}"`).join(', ') || 'none'

/** The song's times as a song with tracks would have them: for its sections and to read its score. */
export function asTracks(doc: ProgramSong): SongDoc {
  const kitOf = (line: ScoreLine): string[] | undefined => {
    const rows = line.parts.flatMap((p) => (p.kind === 'steps' ? Object.keys(p.rows) : p.kind === 'notes' ? p.notes.flatMap((n) => (typeof n.n === 'string' ? [n.n] : [])) : p.kind === 'melody' ? p.notes.split(/\s+/).flatMap((t) => t.split(':')[0]!.split('+')) : []))
    const pieces = [...new Set(rows.filter((r) => r && r !== '|' && r !== 'r' && !/^[A-Ga-g][#b]*-?\d+$/.test(r) && !/^-?\d+(?:\.\d+)?$/.test(r)))]
    return pieces.length ? [...new Set(rows.filter(Boolean))] : undefined
  }
  const lines = doc.score ?? []
  return {
    format: SONG_FORMAT, version: SONG_VERSION, name: doc.name, tempo: doc.tempo!, loop: doc.loop, volume: doc.volume,
    key: doc.key, transpose: doc.transpose, timeSignature: doc.timeSignature, swing: doc.swing,
    // The program gets the notes exactly as written unless the file asks for looser ones.
    humanize: { timing: 0, velocity: 0, ...doc.humanize }, bars: doc.bars,
    sections: doc.sections?.map(({ name, bars, on }) => ({ name, bars: bars!, ...(on === undefined ? {} : { on }) })),
    order: doc.order, loopFrom: doc.loopFrom, seed: doc.seed,
    instruments: Object.fromEntries(lines.map((line) => {
      const pieces = kitOf(line)
      return [line.name, { type: 'code', code: '//', play: 'play', ...(pieces ? { pieces } : {}) }]
    })),
    tracks: lines.map(({ name, mute, transpose, parts }) => ({ name, instrument: name, parts, ...(mute ? { mute } : {}), ...(transpose ? { transpose } : {}) })),
  }
}

export interface SongTimes {
  /** Null: the sound itself says. */
  seconds: number | null
  /** Seconds that play once first. */
  intro: number
  sections: { name: string; start: number; end: number; bar: number; bars: number }[]
  /** Seconds of a bar, 0 without a tempo. */
  bar: number
  bars: number
  beatsPerBar: number
}

export function songTimes(doc: ProgramSong): SongTimes {
  const measured = !!doc.tempo
  const beatsPerBar = measured ? ((doc.timeSignature?.[0] ?? 4) * 4) / (doc.timeSignature?.[1] ?? 4) : 0
  const bar = measured ? (beatsPerBar * 60) / doc.tempo! : 0
  let sections: SongTimes['sections'] = []
  let seconds: number | null = doc.length ?? null
  let bars = seconds !== null && bar ? seconds / bar : 0
  if (doc.sections) {
    const byName = new Map(doc.sections.map((s) => [s.name, s]))
    let at = 0
    sections = (doc.order ?? doc.sections.map((s) => s.name)).flatMap((name) => {
      const s = byName.get(name)
      if (!s || s.on === false) return []
      const long = s.bars && bar ? s.bars * bar : (s.seconds ?? 0)
      const start = at
      at += long
      return [{ name, start, end: at, bar: bar ? start / bar + 1 : 0, bars: bar ? long / bar : 0 }]
    })
    // One multiplication, so the length is the same however the bars are cut up.
    bars = bar ? sections.reduce((sum, s) => sum + s.bars, 0) : 0
    seconds = doc.sections.every((s) => s.bars) && bar ? (Math.round(bars) * beatsPerBar * 60) / doc.tempo! : at
  } else if (doc.bars && bar) {
    bars = doc.bars
    seconds = (doc.bars * beatsPerBar * 60) / doc.tempo!
  } else if (seconds === null && bar && doc.score?.length) {
    const found = songLength(asTracks(doc))
    bars = found.bars
    seconds = found.seconds
  }
  const from = doc.loop ? (doc.loopFrom !== undefined ? (sections.find((s) => s.name === doc.loopFrom)?.start ?? 0) : (doc.intro ?? 0)) : 0
  return { seconds, intro: seconds !== null && from < seconds ? from : 0, sections, bar, bars, beatsPerBar }
}

function integrity(doc: ProgramSong): { errors: string[]; warnings: string[] } {
  const errors = programProblems(doc)
  const warnings: string[] = []
  const sections = doc.sections?.map((s) => s.name) ?? []
  for (const [what, names] of [['section', sections], ['layer', doc.layers?.map((l) => l.name) ?? []], ['line of the score', doc.score?.map((l) => l.name) ?? []]] as const) {
    for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) errors.push(`Two of them are called "${name}" (${what}): each needs its own name.`)
  }
  if (!doc.code && !doc.parts?.some((p) => p.file)) errors.push('A song needs "code" (the program that makes it), "parts" with audio files, or "tracks".')
  if (doc.score?.length && !doc.tempo) errors.push('tempo: a score needs one.')
  if (doc.score?.length && !doc.code) warnings.push('The song has a score but no "code" that plays it.')
  for (const s of doc.sections ?? []) if (doc.tempo ? !s.bars && !s.seconds : !s.seconds) errors.push(`sections, "${s.name}": how long is it? ${doc.tempo ? 'Write bars.' : 'Write seconds (or give the song a tempo and write bars).'}`)
  if (doc.sections && !doc.sections.some((s) => s.on !== false)) errors.push('Every section is turned off: leave at least one on.')
  if (doc.order && !doc.sections) errors.push('"order" needs "sections": it lists section names.')
  for (const name of new Set(doc.order ?? [])) if (doc.sections && !sections.includes(name)) errors.push(`order: there is no section "${name}" (sections: ${listed(sections)}).`)
  if (doc.loopFrom !== undefined && !sections.includes(doc.loopFrom)) errors.push(`loopFrom: there is no section "${doc.loopFrom}" (sections: ${listed(sections)}).`)
  if (doc.key && !parseKey(doc.key)) errors.push(`key: "${doc.key}" is not a key. Write it like "D minor", "F# dorian" or "Bb major".`)
  const layers = doc.layers?.map((l) => l.name) ?? []
  for (const p of doc.parts ?? []) for (const name of Object.keys(p.levels ?? {})) if (!sections.includes(name)) errors.push(`parts, "${p.name}": "levels" names section "${name}" (sections: ${listed(sections)}).`)
  for (const p of doc.parts ?? []) if (p.layer && !layers.includes(p.layer)) errors.push(`parts, "${p.name}": layer "${p.layer}" is not in the song's "layers" (${listed(layers)}).`)
  for (const line of doc.score ?? []) {
    line.parts.forEach((part: SongPart, i) => {
      for (const name of partSections(part) ?? []) if (!sections.includes(name)) errors.push(`score, "${line.name}", part ${i + 1}: there is no section "${name}" (sections: ${listed(sections)}).`)
    })
  }
  if (!errors.length) {
    const { seconds, intro } = songTimes(doc)
    if (seconds !== null && seconds > MAX_SONG_SECONDS) errors.push(`The song is ${Math.round(seconds)} s long; ${MAX_SONG_SECONDS} s is the most there is.`)
    if (doc.sections && doc.length !== undefined && Math.abs(doc.length - seconds!) > 0.01) warnings.push(`"length" is ignored: the sections make the song ${seconds!.toFixed(2)} s long.`)
    if (doc.intro && doc.loop && intro === 0 && doc.loopFrom === undefined) errors.push(`intro: ${doc.intro} s is not shorter than the song${seconds === null ? ', whose "length" is not written' : ` (${seconds.toFixed(1)} s)`}.`)
  }
  return { errors, warnings }
}

export function validateProgramSong(value: unknown): ProgramSongResult {
  const raw = value as { tracks?: unknown } | null
  if (raw && typeof raw === 'object' && raw.tracks !== undefined) return { ok: false, error: 'tracks: a song made by a program has no tracks. Notes for the program to play go into "score": [{ "name", "parts" }]; the sound is what "code" returns.' }
  const parsed = ProgramSongSchema.safeParse(value)
  if (!parsed.success) return { ok: false, error: issueLines(parsed.error) }
  const { errors, warnings } = integrity(parsed.data)
  if (errors.length) return { ok: false, error: [...new Set(errors)].slice(0, 8).join('\n') }
  const unknown = unknownFields(value, parsed.data).filter((f) => !f.startsWith('$'))
  if (unknown.length) warnings.unshift(`Not part of a song made by a program, so ignored: ${unknown.slice(0, 8).join(', ')}.`)
  return { ok: true, doc: parsed.data, warnings }
}

export type AnySongResult = (ProgramSongResult & { program: true }) | (SongParseResult & { program: false })

/** Reads a song of either kind. */
export const validateAnySong = (value: unknown): AnySongResult => (isProgram(value) ? { ...validateProgramSong(value), program: true } : { ...validateSong(value), program: false })

export function parseAnySong(text: string): AnySongResult {
  try {
    return validateAnySong(JSON.parse(text))
  } catch {
    // Its message is about the text.
    return { ...parseSong(text), program: false }
  }
}

/** The notes of every line that plays, as written, in seconds. */
function writtenNotes(doc: ProgramSong, times: SongTimes, sampleRate: number): { line: ScoreLine; notes: HeardNote[] }[] {
  const lines = doc.score ?? []
  if (!lines.some((l) => !l.mute)) return []
  const jobs = new Map(codeJobs(asTracks(doc), sampleRate).map((job) => [job.track, job.notes]))
  // Behind an intro the notes of the loop's start come again after the end: the sound itself is laid there instead.
  return lines.flatMap((line) => {
    const notes = jobs.get(line.name)
    return notes ? [{ line, notes: notes.filter((n) => n.time < times.seconds! - 1e-4).map((n) => ({ ...n, midi: Number.isFinite(n.midi) ? n.midi : null })) }] : []
  })
}

const scoreSong = (doc: ProgramSong, times: SongTimes): ScoreSong => ({ beat: 60 / doc.tempo!, beatsPerBar: times.beatsPerBar, sections: times.sections, transpose: doc.transpose ?? 0 })

/** The notes of every line with what the person changed about them, for showing and changing them. */
export function tracedScore(doc: ProgramSong): { name: string; line: ScoreLine; notes: TracedNote[] }[] {
  const times = songTimes(doc)
  return writtenNotes(doc, times, 48000).map(({ line, notes }) => ({ name: line.name, line, notes: traceNotes(notes, line, scoreSong(doc, times)) }))
}

/** Tempo, bars and sections as the program gets them, and the notes of its score in seconds. */
export function songForProgram(doc: ProgramSong, sampleRate: number): { song: CodeSong; score: NonNullable<ProgramJob['score']> } {
  const times = songTimes(doc)
  const score: NonNullable<ProgramJob['score']> = {}
  for (const line of doc.score ?? []) score[line.name] = []
  for (const { line, notes } of writtenNotes(doc, times, sampleRate)) score[line.name] = withChanges(notes, line, scoreSong(doc, times))
  return {
    song: {
      tempo: doc.tempo ?? 0,
      beat: doc.tempo ? 60 / doc.tempo : 0,
      bar: times.bar,
      beatsPerBar: times.beatsPerBar,
      bars: times.bars,
      seconds: times.seconds ?? 0,
      key: doc.key ?? '',
      transpose: doc.transpose ?? 0,
      loop: doc.loop,
      intro: times.intro,
      sections: times.sections,
    },
    score,
  }
}

