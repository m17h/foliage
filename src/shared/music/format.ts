/**
 * Songs (`music/<name>.song.json`, format `foliage.song`): music written as notes, chords and drum
 * patterns, so a person or an agent can change one thing (the tempo, one instrument, bar 5) without
 * making the piece again. The editor renders a song to audio in the background and the game plays
 * the rendered audio (see ./README.md).
 *
 *   {
 *     "format": "foliage.song", "version": 1,
 *     "name": "Lantern Street at dusk", "tempo": 92, "key": "D major",
 *     "sections": [{ "name": "verse", "bars": 8 }, { "name": "bridge", "bars": 4 }],
 *     "order": ["verse", "bridge", "verse"],
 *     "layers": [{ "name": "danger", "on": false }],
 *     "tracks": [
 *       { "name": "Piano", "instrument": "felt-piano", "gain": -4, "sends": { "hall": -14 },
 *         "parts": [{ "in": "verse", "kind": "chords", "progression": "Dadd9 Bm7 Gmaj7 A", "style": "broken", "repeat": "fill" }] },
 *       { "name": "War drums", "instrument": "orchestral-percussion-kit", "layer": "danger",
 *         "parts": [{ "kind": "steps", "rows": { "taiko": "X..x..x.X..x..xx" }, "repeat": "fill" }] }
 *     ]
 *   }
 *
 * A part's `bar` counts from the start of its section and it stops where the section ends, so
 * sections can be reordered, repeated and turned off without touching the notes.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { Bus, ChordsPart, Effect, Instrument, Master, MelodyPart, NotesPart, Num, Param, StepsPart } from './engine/spec/schema'
import { parseKey } from './engine/music/theory'
import { getPreset, instrumentRecordings, listPresets } from './engine/presets/index'

export const SONG_FORMAT = 'foliage.song'
export const SONG_VERSION = 1
export const SONG_FILE_SUFFIX = '.song.json'
export const SONG_FOLDER = 'music'

export { isSongRef as isSongPath } from './rendered'

const label = z.string().trim().min(1).max(60)

const placement = {
  /** The section (or sections) the part plays in; left out: every section. */
  in: z.union([label, z.array(label).min(1).max(24)]).optional(),
  /** How often the part plays back to back; "fill" repeats it to the end of the section. */
  repeat: z.union([z.number().int().min(1).max(256), z.literal('fill')]).optional(),
  /** Bar of the section the part starts in, from 1. */
  bar: z.number().int().min(1).max(512).optional(),
  /** Silences this part without losing it. */
  mute: z.boolean().optional(),
}
export const SongPartSchema = z.discriminatedUnion('kind', [
  NotesPart.omit({ until: true }).extend(placement),
  MelodyPart.omit({ until: true }).extend(placement),
  StepsPart.omit({ until: true }).extend(placement),
  ChordsPart.omit({ until: true }).extend(placement),
])
export type SongPart = z.infer<typeof SongPartSchema>

export const SongTrackSchema = z.object({
  name: label,
  /** A built-in instrument ("felt-piano") or a key of the song's own `instruments`. */
  instrument: z.string().min(1).max(80),
  /** Loudness in dB (0 as the instrument is, -6 half as loud, -60 silent). */
  gain: Num.optional(),
  /** dB on top of `gain` in a section: { "verse": -4 }. */
  levels: z.record(label, z.number().min(-60).max(24)).optional(),
  /** -1 left .. 1 right. */
  pan: Param.optional(),
  mute: z.boolean().optional(),
  /** The layer the track belongs to: it is heard only while the game has that layer up. */
  layer: label.optional(),
  /** Semitones up or down for the whole track. */
  transpose: z.number().min(-48).max(48).optional(),
  effects: z.array(Effect).max(16).optional(),
  /** Bus name -> level in dB. "room", "hall" and "echo" exist without being written down. */
  sends: z.record(z.string(), z.number()).optional(),
  /** The bus the track plays through instead of going straight into the mix: one amp or compressor for several tracks. */
  out: z.string().optional(),
  humanize: z.object({ timing: z.number().min(0).max(60).optional(), velocity: z.number().min(0).max(1).optional() }).optional(),
  parts: z.array(SongPartSchema).max(200),
})
export type SongTrack = z.infer<typeof SongTrackSchema>

export const SongSectionSchema = z.object({ name: label, bars: z.number().int().min(1).max(128), on: z.boolean().optional() })
export type SongSection = z.infer<typeof SongSectionSchema>
export const SongLayerSchema = z.object({ name: label, on: z.boolean().optional() })

export const SongDocSchema = z.object({
  format: formatField(SONG_FORMAT),
  version: z.literal(SONG_VERSION).default(SONG_VERSION),
  name: z.string().max(80).default(''),
  /** The mood and what it is for, in a sentence. */
  description: z.string().max(600).optional(),
  tempo: z.number().min(30).max(300),
  key: z.string().max(40).optional(),
  /** Moves every pitched track by semitones: how "Key" is changed by hand without rewriting notes. */
  transpose: z.number().int().min(-24).max(24).optional(),
  timeSignature: z.tuple([z.number().int().min(1).max(16), z.number().int().min(1).max(16)]).optional(),
  swing: z.number().min(0).max(1).optional(),
  /** false: plays once and rings out (a win or lose stinger). */
  loop: z.boolean().default(true),
  /** The section the loop goes back to: what comes before it plays once, as an intro. */
  loopFrom: label.optional(),
  /** How loud the song plays in the game (0..1). */
  volume: z.number().min(0).max(1).default(0.8),
  /** Length in bars of a song without sections. */
  bars: z.number().int().min(1).max(256).optional(),
  sections: z.array(SongSectionSchema).min(1).max(24).optional(),
  /** Section names in the order they play (repeats allowed); left out: as listed. */
  order: z.array(label).min(1).max(64).optional(),
  layers: z.array(SongLayerSchema).max(6).optional(),
  humanize: z.object({ timing: z.number().min(0).max(60).optional(), velocity: z.number().min(0).max(1).optional() }).optional(),
  instruments: z.record(z.string(), Instrument).optional(),
  tracks: z.array(SongTrackSchema).min(1).max(32),
  buses: z.record(z.string(), Bus).optional(),
  master: Master.optional(),
  /** Changes the small random variations of the performance. */
  seed: z.number().int().optional(),
  /** Places the person set by hand ("tempo", "tracks/Piano/gain"): the agent's tool leaves them as they are. */
  hand: z.array(z.string().max(200)).max(200).optional(),
})
export type SongDoc = z.infer<typeof SongDocSchema>
export type SongDocInput = z.input<typeof SongDocSchema>

/** Longest song that is rendered: six minutes. */
export const MAX_SONG_SECONDS = 360

export type SongParseResult = { ok: true; doc: SongDoc; warnings: string[] } | { ok: false; error: string }

function issueLines(error: z.ZodError): string {
  const lines: string[] = []
  const walk = (issues: readonly z.core.$ZodIssue[], base: PropertyKey[]): void => {
    for (const issue of issues) {
      const path = [...base, ...issue.path]
      // A union says only "invalid input": show the closest option's own problems.
      if (issue.code === 'invalid_union' && issue.errors.length > 0) {
        const closest = [...issue.errors].sort((a, b) => Math.max(...b.map((i) => i.path.length), 0) - Math.max(...a.map((i) => i.path.length), 0))[0]
        if (closest?.length) {
          walk(closest, path)
          continue
        }
      }
      let message = issue.message
      if (path.at(-1) === 'kind') message = 'needs a "kind": notes, melody, steps or chords'
      lines.push(`${path.length ? path.map(String).join('.') : '(root)'}: ${message}`)
    }
  }
  walk(error.issues, [])
  return [...new Set(lines)].slice(0, 6).join('\n')
}

/** Fields that are not part of the format: the reader drops them silently, which hides typing mistakes. */
function unknownFields(input: unknown, parsed: unknown, path = ''): string[] {
  if (Array.isArray(input) && Array.isArray(parsed)) return input.flatMap((item, i) => unknownFields(item, parsed[i], `${path}.${i}`))
  if (!input || !parsed || typeof input !== 'object' || typeof parsed !== 'object') return []
  return Object.entries(input).flatMap(([key, value]) => {
    const at = path ? `${path}.${key}` : key
    return key in parsed ? unknownFields(value, (parsed as Record<string, unknown>)[key], at) : [at.replace(/^\./, '')]
  })
}

const listed = (names: Iterable<string>): string => [...names].map((n) => `"${n}"`).join(', ') || 'none'

function duplicates(names: readonly string[]): string[] {
  return [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
}

/** The buses every song has without writing them down. */
export const STOCK_BUSES = ['room', 'hall', 'echo'] as const

/** The nearest built-in instrument names to a wrong one. */
export function similarInstruments(name: string, limit = 6): string[] {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)
  const scored = instrumentList().map((item) => ({ id: item.id, score: words.filter((w) => `${item.id} ${item.category} ${item.tags.join(' ')}`.includes(w)).length }))
  const hits = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
  return (hits.length ? hits : scored).slice(0, limit).map((s) => s.id)
}

function integrity(doc: SongDoc): { error: string | null; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const sections = doc.sections?.map((s) => s.name) ?? []
  const layers = doc.layers?.map((l) => l.name) ?? []
  for (const [what, names] of [['section', sections], ['layer', layers], ['track', doc.tracks.map((t) => t.name)]] as const) {
    for (const name of duplicates(names)) errors.push(`Two ${what}s are called "${name}": each needs its own name.`)
  }
  if (doc.sections && doc.bars !== undefined) warnings.push('"bars" is ignored because the song has sections: their bars add up to its length.')
  if (doc.order && !doc.sections) errors.push('"order" needs "sections": it lists section names.')
  for (const name of new Set(doc.order ?? [])) if (doc.sections && !sections.includes(name)) errors.push(`order: there is no section "${name}" (sections: ${listed(sections)}).`)
  if (doc.loopFrom !== undefined) {
    const on = (doc.order ?? sections).filter((name) => doc.sections?.find((s) => s.name === name)?.on !== false)
    if (!sections.includes(doc.loopFrom)) errors.push(`loopFrom: there is no section "${doc.loopFrom}" (sections: ${listed(sections)}).`)
    else if (!doc.loop) warnings.push('"loopFrom" does nothing: the song plays once ("loop": false).')
    else if (!on.includes(doc.loopFrom)) warnings.push(`"loopFrom" does nothing now: section "${doc.loopFrom}" is off or not in the order.`)
  }
  if (doc.key && !parseKey(doc.key)) errors.push(`key: "${doc.key}" is not a key. Write it like "D minor", "F# dorian" or "Bb major".`)
  const buses = new Set<string>([...STOCK_BUSES, ...Object.keys(doc.buses ?? {})])
  doc.tracks.forEach((track, i) => {
    if (!doc.instruments?.[track.instrument]) {
      const preset = getPreset(track.instrument)
      if (!preset || preset.kind !== 'instrument') errors.push(`tracks.${i} (${track.name}): there is no instrument "${track.instrument}". Close ones: ${similarInstruments(track.instrument).join(', ')}.`)
    }
    if (track.layer && !layers.includes(track.layer)) errors.push(`tracks.${i} (${track.name}): layer "${track.layer}" is not in the song's "layers" (${listed(layers)}).`)
    for (const name of Object.keys(track.levels ?? {})) if (!sections.includes(name)) errors.push(`tracks.${i} (${track.name}): "levels" names section "${name}" (sections: ${listed(sections)}).`)
    for (const bus of [...Object.keys(track.sends ?? {}), ...(track.out ? [track.out] : [])]) if (!buses.has(bus)) errors.push(`tracks.${i} (${track.name}): there is no bus "${bus}" (${listed(buses)}).`)
    track.parts.forEach((part, p) => {
      for (const name of partSections(part) ?? []) {
        if (!doc.sections) errors.push(`tracks.${i}.parts.${p} (${track.name}): "in" names section "${name}", but the song has no sections.`)
        else if (!sections.includes(name)) errors.push(`tracks.${i}.parts.${p} (${track.name}): there is no section "${name}" (sections: ${listed(sections)}).`)
      }
    })
    // Code can play by itself (`audio.each`).
    if (track.parts.length === 0 && doc.instruments?.[track.instrument]?.type !== 'code') warnings.push(`Track "${track.name}" has no parts, so it is silent.`)
  })
  if (doc.sections && !doc.sections.some((s) => s.on !== false)) errors.push('Every section is turned off: leave at least one on.')
  return { error: errors.length ? [...new Set(errors)].slice(0, 8).join('\n') : null, warnings }
}

export function partSections(part: SongPart): string[] | null {
  return part.in === undefined ? null : Array.isArray(part.in) ? part.in : [part.in]
}

/** Validates an already parsed value as a song. Errors name the place and what is allowed. */
export function validateSong(value: unknown): SongParseResult {
  const parsed = SongDocSchema.safeParse(value)
  if (!parsed.success) return { ok: false, error: issueLines(parsed.error) }
  const { error, warnings } = integrity(parsed.data)
  if (error) return { ok: false, error }
  const unknown = unknownFields(value, parsed.data).filter((f) => !f.startsWith('$'))
  if (unknown.length) warnings.unshift(`Not part of a song, so ignored: ${unknown.slice(0, 8).join(', ')}.`)
  return { ok: true, doc: parsed.data, warnings }
}

/** Parses song file text. Never throws. */
export function parseSong(text: string): SongParseResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    return { ok: false, error: `Not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}` }
  }
  return validateSong(value)
}

export interface InstrumentInfo {
  id: string
  /** Plain name for the editor's picker: "Felt hybrid piano". */
  label: string
  /** Heading it is listed under. */
  category: string
  kit: boolean
  /** Real recorded notes, not synthesized. */
  recorded: boolean
  description: string
  tags: string[]
}

const CATEGORY_LABELS: Record<string, string> = {
  keys: 'Keys', mallet: 'Bells and mallets', guitar: 'Guitar', pluck: 'Plucked', bass: 'Bass', lead: 'Lead', pad: 'Pads', strings: 'Strings',
  brass: 'Brass', wind: 'Wind', texture: 'Textures', percussion: 'Drums and percussion', drums: 'Drums and percussion', retro: 'Retro',
}

function plain(id: string): string {
  const words = id.replaceAll('-', ' ').replace(/\b(fm|808)\b/g, (w) => w.toUpperCase())
  return words.charAt(0).toUpperCase() + words.slice(1)
}

let instruments: InstrumentInfo[] | undefined
export function instrumentList(): InstrumentInfo[] {
  return (instruments ??= listPresets({ kind: 'instrument' }).filter((preset) => !preset.hidden).map((preset) => {
    return {
      id: preset.name,
      label: plain(preset.name),
      category: CATEGORY_LABELS[preset.category] ?? 'Other',
      kit: (preset.spec as { type: string }).type === 'kit',
      recorded: !!preset.tags?.includes('recorded'),
      description: preset.description,
      tags: preset.tags ?? [],
    }
  }))
}

export const instrumentLabel = (id: string): string => instrumentList().find((i) => i.id === id)?.label ?? plain(id)

/** The sets of recorded notes a song needs (./recorded.ts). */
export function songRecordings(doc: Pick<SongDoc, 'instruments' | 'tracks'>): string[] {
  return [...new Set(doc.tracks.flatMap((t) => instrumentRecordings(doc.instruments?.[t.instrument] ?? { type: 'preset', name: t.instrument })))]
}

/** The names a drum kit's `steps` rows use, or null for a pitched instrument. */
export function kitPieces(doc: Pick<SongDoc, 'instruments'>, instrument: string): string[] | null {
  let found: unknown = doc.instruments?.[instrument] ?? getPreset(instrument)?.spec
  for (let i = 0; i < 4 && (found as { type?: string } | undefined)?.type === 'preset'; i++) found = getPreset((found as { name: string }).name)?.spec
  const kit = found as { type?: string; pieces?: Record<string, unknown> } | undefined
  if (kit?.type === 'code') return Array.isArray(kit.pieces) ? (kit.pieces as string[]) : null
  return kit?.type === 'kit' ? Object.keys(kit.pieces ?? {}) : null
}

/** The code files a song's instruments are in. Works on a song as written, valid or not. */
export function songCodeFiles(song: unknown): string[] {
  const list = (song as { instruments?: unknown } | null)?.instruments
  if (!list || typeof list !== 'object') return []
  return [...new Set(Object.values(list).flatMap((i) => {
    const { type, file } = (i ?? {}) as { type?: unknown; file?: unknown }
    return type === 'code' && typeof file === 'string' ? [file.replaceAll('\\', '/')] : []
  }))]
}

/** The song with the text of its code files in it (`read` gives null for a missing file), so it is complete without the project. */
export function withSongCode<T>(song: T, read: (file: string) => string | null): T {
  if (!songCodeFiles(song).length) return song
  const { instruments } = song as { instruments: Record<string, unknown> }
  return {
    ...song,
    instruments: Object.fromEntries(Object.entries(instruments).map(([name, i]) => {
      const { type, file } = (i ?? {}) as { type?: unknown; file?: unknown }
      if (type !== 'code' || typeof file !== 'string') return [name, i]
      return [name, { ...(i as object), code: read(file.replaceAll('\\', '/')) ?? '' }]
    })),
  }
}
