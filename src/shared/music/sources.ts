/**
 * Where the recorded instruments come from: who made them, under which licence, and the credit a
 * game that uses them has to give. Every licence was read at its source on 2026-12-21
 * (scripts/music-samples/sources.mjs has the commits). From this list come the "Sources" of a song
 * on the Sounds page, the CREDITS.txt of an export, and the switch for instruments that need no credit.
 */
import { codeSounds, songSoundFiles } from './code/sounds'
import { getPreset, instrumentRecordings } from './engine/presets/index'
import { instrumentList, songRecordings, type SongDoc } from './format'

export interface SoundSource {
  id: string
  /** What it is called. */
  name: string
  by: string
  /** As people read it, and where its text is. */
  licence: string
  licenceUrl: string
  url: string
  /** The words a game must show somewhere; null: none are asked for. */
  credit: string | null
}

const CC0 = { licence: 'Public domain (CC0 1.0)', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', credit: null }

export const SOUND_SOURCES: readonly SoundSource[] = [
  { id: 'vcsl', name: 'Versilian Community Sample Library', by: 'Versilian Studios and contributors', url: 'https://github.com/sgossner/VCSL', ...CC0 },
  { id: 'vsco2', name: 'VSCO 2 Community Edition', by: 'Versilian Studios with Ivy Audio', url: 'https://github.com/sgossner/VSCO-2-CE', ...CC0 },
  { id: 'fsbs', name: 'Electric guitar FSBS, direct', by: 'the FreePats project', url: 'https://github.com/freepats/electric-guitar-FSBS-direct', ...CC0 },
  { id: 'rusty', name: 'Big Rusty Drums', by: 'Karoryfer Samples', url: 'https://github.com/sfzinstruments/karoryfer.big-rusty-drums', ...CC0 },
  { id: 'red-library', name: 'Red Library, USC / Sunset Editorial sound effect collection', by: 'Sunset Editorial and USC, as published on the Internet Archive', url: 'https://archive.org/details/sound-effect-libraries-red-gold-sunset-editorial', ...CC0 },
  {
    id: 'muldjord',
    name: 'MuldjordKit',
    by: 'Lars Muldjord, for DrumGizmo',
    url: 'https://github.com/freepats/muldjordkit',
    licence: 'Creative Commons Attribution 4.0 (CC BY 4.0)',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    credit: 'Drum samples provided by DrumGizmo.org.',
  },
]

/** The sources of each set of recordings (./recorded.json). */
export const RECORDING_SOURCES: Record<string, readonly string[]> = {
  ...Object.fromEntries(['grand-piano', 'harpsichord', 'harp', 'saxophone', 'ocarina', 'recorder', 'organ', 'glass-harmonica', 'glockenspiel', 'marimba', 'vibraphone', 'xylophone', 'tubular-bells', 'hand-chimes', 'kalimba', 'timpani', 'drum-kit', 'hand-percussion'].map((set) => [set, ['vcsl']])),
  ...Object.fromEntries(['strings', 'strings-short', 'strings-plucked', 'strings-tremolo', 'violin', 'double-bass-plucked', 'flute', 'oboe', 'clarinet', 'bassoon', 'horn', 'trumpet', 'trombone', 'tuba'].map((set) => [set, ['vsco2']])),
  'orchestra-percussion': ['vcsl', 'vsco2'],
  'electric-guitar': ['fsbs'],
  'garage-kit': ['rusty'],
  'rock-kit': ['muldjord'],
}

const byId = (ids: Iterable<string>): SoundSource[] => {
  const wanted = new Set(ids)
  return SOUND_SOURCES.filter((s) => wanted.has(s.id))
}
const sourcesOf = (recordings: readonly string[]): SoundSource[] => byId(recordings.flatMap((name) => RECORDING_SOURCES[name] ?? []))
/** The sources of recordings by name; `other` knows sets that are not instruments (null: it does not). */
export const recordingSources = (names: readonly string[], other: (name: string) => string[] | null = () => null): SoundSource[] => byId(names.flatMap((name) => other(name) ?? RECORDING_SOURCES[name] ?? []))
const asksCredit = (recording: string): boolean => sourcesOf([recording]).some((s) => s.credit)

/** The recordings a song plays, in its instruments and in code. The code must be in it (`withSongCode`). */
function playedRecordings(doc: Pick<SongDoc, 'instruments' | 'tracks'>): string[] {
  const used = new Set(doc.tracks.map((t) => t.instrument))
  const inCode = Object.entries(doc.instruments ?? {}).flatMap(([name, i]) => (i.type === 'code' && used.has(name) ? codeSounds(i.code).recordings : []))
  return [...new Set([...songRecordings(doc), ...inCode])]
}

export interface SongSources {
  sources: SoundSource[]
  /** Sound files of the project that its instruments play: the owner of the project knows their terms. */
  files: string[]
}

export const songSources = (doc: Pick<SongDoc, 'instruments' | 'tracks'>): SongSources => ({ sources: sourcesOf(playedRecordings(doc)), files: songSoundFiles(doc) })

const spec = (id: string) => ({ type: 'preset', name: id }) as const

/** The sources of an instrument from the list; those that ask for a credit in `credit`. */
export function instrumentSources(id: string): { sources: SoundSource[]; credit: SoundSource[] } {
  const sources = getPreset(id) ? sourcesOf(instrumentRecordings(spec(id))) : []
  return { sources, credit: sources.filter((s) => s.credit) }
}
export const needsCredit = (id: string): boolean => instrumentSources(id).credit.length > 0

/** Instruments near to one that needs a credit that need none: of the same kind, sharing the most words. */
export function creditFree(id: string): string[] {
  const list = instrumentList()
  const wanted = list.find((i) => i.id === id)
  return list
    .filter((i) => i.id !== id && i.kit === (wanted?.kit ?? false) && !needsCredit(i.id))
    .map((i) => ({ id: i.id, score: i.tags.filter((t) => wanted?.tags.includes(t)).length + (i.category === wanted?.category ? 0.5 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((i) => i.id)
}

/** What in a song needs a credit, in words that say what to do about it; none: nothing does. */
export function creditProblems(doc: Pick<SongDoc, 'instruments' | 'tracks'>): string[] {
  const out: string[] = []
  for (const track of doc.tracks) {
    const own = doc.instruments?.[track.instrument]
    const recordings = own?.type === 'code' ? codeSounds(own.code).recordings : instrumentRecordings(own ?? spec(track.instrument))
    const asking = recordings.filter(asksCredit)
    if (!asking.length) continue
    const instead = own ? Object.keys(RECORDING_SOURCES).filter((name) => !asksCredit(name) && /kit/.test(name) === /kit/.test(asking[0]!)).slice(-2) : creditFree(track.instrument)
    out.push(`Track "${track.name}" plays ${own ? `the recording ${asking.join(', ')}` : track.instrument}, which needs a credit. Use one that needs none: ${instead.join(', ')}.`)
  }
  return out
}

/** The lines of an instrument list (a guide's "- id: …") without those that need a credit. */
export const withoutCredited = (text: string): string =>
  text.split('\n').filter((line) => { const id = /^- ([a-z0-9-]+):/.exec(line)?.[1]; return !id || !needsCredit(id) }).join('\n')

const CHANGED = 'Changed: the recordings were shortened, tuned, levelled and mixed.'

/** The credits file of a game, or null when none of its songs plays a recording. */
export function creditsText(game: string, songs: readonly { name: string; sources: readonly SoundSource[] }[]): string | null {
  const all = byId(songs.flatMap((s) => s.sources.map((x) => x.id)))
  // npm packages that programs make sounds with (program/packages.ts).
  const packages = [...new Map(songs.flatMap((s) => s.sources.filter((x) => x.id.startsWith('npm:')).map((x) => [x.name, x] as const))).values()]
  if (!all.length && !packages.length) return null
  const block = (s: SoundSource): string => {
    const where = songs.filter((song) => song.sources.some((x) => x.id === s.id)).map((song) => song.name)
    return [...(s.credit ? [s.credit] : []), `${s.name}, by ${s.by}`, `Licence: ${s.licence}`, ...(s.licenceUrl ? [s.licenceUrl] : []), `From: ${s.url}`, ...(s.credit ? [CHANGED] : []), `Heard in: ${[...new Set(where)].join(', ')}`].join('\n')
  }
  const asked = all.filter((s) => s.credit)
  const free = all.filter((s) => !s.credit)
  return [
    `${game}: sound credits`,
    '',
    ...(asked.length
      ? ['These recordings may be used in any game, also one that is sold, as long as they are credited.', 'Keep this file with the game, or show these lines in its credits.', '', ...asked.flatMap((s) => [block(s), ''])]
      : []),
    ...(free.length ? [asked.length ? 'These ask for nothing. With thanks to the people who recorded them:' : 'The game uses these recordings. They ask for no credit; this is a thank you to the people who made them.', '', ...free.flatMap((s) => [block(s), ''])] : []),
    ...(packages.length ? ['Sounds were made with these programs. The game carries the sounds, not the programs:', '', ...packages.flatMap((s) => [block(s), ''])] : []),
  ].join('\n').trimEnd() + '\n'
}

/** The name of that file, beside the game. */
export const CREDITS_FILE = 'CREDITS.txt'
