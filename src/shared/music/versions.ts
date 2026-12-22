/**
 * Versions of a song (or another sound) to compare by ear on the Sounds page: the one before the last
 * round of changes, and the ones the AI offers to choose from. They are kept beside the project's
 * files in `.foliage/earlier/`, never in the song and never in an exported game, and go once the
 * person has chosen. Pure: the editor's side is renderer/sounds-page/versions.ts.
 */
import { z } from 'zod'
import { changeSong, handChanged } from './edit'

/** Folder and file in the project's `.foliage` folder. */
export const VERSIONS_FOLDER = 'earlier'
export const VERSIONS_FILE = `${VERSIONS_FOLDER}/sounds.json`
/** Versions the AI may offer at once. */
export const MOST_CHOICES = 5
/** Characters the file may hold: the oldest versions go first. */
export const VERSIONS_LIMIT = 1_500_000

const Side = z.object({
  song: z.record(z.string(), z.unknown()),
  /** The text of its instruments' code files as they were. */
  code: z.record(z.string(), z.string()).default({}),
})
/** One whole version of a song. */
export type SongVersion = z.infer<typeof Side>

const Before = Side.extend({
  at: z.number(),
  by: z.enum(['ai', 'you', 'file']),
  /** The AI's replies that made the change, so all of one reply counts as one change. */
  turn: z.string().nullable().default(null),
})
/** The song as it was before the last round of changes. */
export type BeforeVersion = z.infer<typeof Before>
export type ChangedBy = BeforeVersion['by']

const Choice = Side.extend({ name: z.string(), about: z.string().optional() })
export type SongChoice = z.infer<typeof Choice>

const Entry = z.object({
  before: Before.optional(),
  offer: z.object({ at: z.number(), ask: z.string().optional(), choices: z.array(Choice).min(1).max(MOST_CHOICES) }).optional(),
  /** What the person chose last, for the AI. `told`: a message has said it. */
  answer: z.object({ at: z.number(), text: z.string(), told: z.boolean().default(false) }).optional(),
})
export type VersionEntry = z.infer<typeof Entry>
export type Versions = Record<string, VersionEntry>

const FORMAT = 'foliage.versions'

/** The versions in a file; what cannot be read is left out. */
export function parseVersions(text: string | null): Versions {
  if (!text) return {}
  try {
    const value = JSON.parse(text) as { format?: unknown; sounds?: unknown }
    if (value?.format !== FORMAT || !value.sounds || typeof value.sounds !== 'object') return {}
    return Object.fromEntries(Object.entries(value.sounds).flatMap(([ref, entry]) => {
      const r = Entry.safeParse(entry)
      return r.success ? [[ref, r.data]] : []
    }))
  } catch {
    return {}
  }
}

const newest = (e: VersionEntry): number => Math.max(e.before?.at ?? 0, e.offer?.at ?? 0, e.answer?.at ?? 0)

/** The file's text. Too much for it: earlier versions go first, oldest first, then the oldest entries whole. */
export function versionsText(versions: Versions, limit = VERSIONS_LIMIT): string {
  const kept = Object.entries(versions).filter(([, e]) => e.before || e.offer || e.answer).sort(([, a], [, b]) => newest(b) - newest(a))
  const size = (e: VersionEntry): number => JSON.stringify(e).length + 200
  let left = limit
  const sounds: Versions = {}
  for (const [ref, entry] of kept) {
    const { before: _before, ...rest } = entry
    const fits = [entry, rest as VersionEntry].find((e) => (e.before || e.offer || e.answer) && size(e) <= left)
    if (!fits) continue
    left -= size(fits)
    sounds[ref] = fits
  }
  return `${JSON.stringify({ format: FORMAT, version: 1, sounds })}\n`
}

/** How long after its start a round takes in later changes: half an hour for the person’s own, a day for the AI’s. */
const ROUND_MS = { you: 30 * 60_000, ai: 24 * 3600_000, file: 24 * 3600_000 }

/**
 * The version to compare with after a change: the state just before a new round, or the one there
 * already. All of one reply is one round. The person's touches after an AI change belong to it, so
 * what they compare with stays the song before the AI changed it.
 */
export function beforeAfterChange(known: BeforeVersion | undefined, was: SongVersion, change: { by: ChangedBy; turn: string | null; at: number }): BeforeVersion {
  const fresh: BeforeVersion = { ...was, ...change }
  if (!known || change.at - known.at > ROUND_MS[known.by]) return fresh
  if (change.by === 'you') return known
  return change.by === known.by && change.turn === known.turn ? known : fresh
}

const WORDS: Record<string, string> = { gain: 'volume', pan: 'left and right', on: 'on or off', loopFrom: 'where it goes round', transpose: 'key', humanize: 'loose timing', instrument: 'instrument', levels: 'volume in', sends: 'echo and room' }

/** A place in a song or sound in plain words: "tracks/Harp/gain" is "Harp volume". */
export function placeWords(at: string): string {
  const [first = '', name, field, ...rest] = at.split('/')
  const word = (step: string): string => WORDS[step] ?? step
  if (first === 'sliders' && name) return name
  if (first === 'score' && name) return `notes of ${name}`
  if (name === undefined || !['parts', 'tracks', 'sections', 'layers', 'buses'].includes(first)) return word(first)
  return [name, field ? word(field) : '', field === 'levels' ? rest[0] : ''].filter(Boolean).join(' ')
}

/** What the person set by hand in the song now that another version does not have, in plain words. */
export function handLost(now: Record<string, unknown>, other: Record<string, unknown>): string[] {
  return [...new Set(handChanged(now, other).map(({ at }) => placeWords(at)))]
}

/** A choice as a whole song: written out, or as changes to the song there is. */
export function choiceSong(now: Record<string, unknown> | null, choice: { name: string; song?: Record<string, unknown>; changes?: { at: string; to?: unknown }[] }): Record<string, unknown> {
  if (choice.song && !choice.changes) return choice.song
  if (choice.changes && !choice.song) {
    if (!now) throw new Error(`Version "${choice.name}" has changes, but there is no song to change yet: write it with song.`)
    return changeSong(now, choice.changes)
  }
  throw new Error(`Version "${choice.name}" needs song (the whole song) or changes (parts of the song there is).`)
}
