/**
 * The recordings an instrument written as code plays with `audio.sample(...)`: bundled ones by name
 * ("electric-guitar", "rock-kit/snare") and sound files of the project ("sounds/clank.wav").
 *
 * Which ones is read from the code itself: their names stand in quotes in it. That way a song is
 * rendered again when one of its files changes, and says where its sounds are from, without running
 * anything. The code only ever gets sound that was handed to it, decoded; it has no way to a file.
 */
import { recordedZones, recordingNames, type RecordedNote } from '../recorded'

/** Decoded sound at 48 kHz in 16 bits; sample * `scale` is -1..1. `right` null: one channel. */
export interface HandedSound {
  left: Int16Array
  right: Int16Array | null
  scale: number
}

/** A stretch of a sound, in samples. */
export interface SoundNeed {
  /** The sound as it was handed over: a recording's name, or a file with the hash of what is in it. */
  id: string
  from: number
  to: number
}

/** Where the player gets sound from. */
export interface SoundShelf {
  /** Samples of a sound, or null when it was not handed over. */
  length(id: string): number | null
  /** The stretch, or null when it has not arrived yet. */
  take(need: SoundNeed): HandedSound | null
}

/** Thrown by the player when it meets sound that has not arrived yet. */
export class SoundsNeeded extends Error {
  constructor(readonly needs: SoundNeed[]) {
    super('Recordings are still on their way.')
  }
}

/** Characters of a sound file's SHA-256 that stand for what is in it. */
export const SOUND_HASH = 24

const AUDIO = String.raw`\.(?:wav|mp3|ogg|oga|opus|flac|m4a|aac|webm)`
const FILES = [`'([^'\\n]*${AUDIO})'`, `"([^"\\n]*${AUDIO})"`, `\`([^\`\\n]*${AUDIO})\``].map((source) => new RegExp(source, 'gi'))

export const isSoundFile = (name: string): boolean => new RegExp(`${AUDIO}$`, 'i').test(name)
/** A file inside the project, written from its folder on. */
export const insideProject = (path: string): boolean => !/^[/\\]|^[a-z][a-z0-9+.-]*:|(?:^|[/\\])\.\.(?:[/\\]|$)/i.test(path)
export const cleanPath = (path: string): string => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')

/** The names of recordings and the sound files a piece of code speaks of, when it plays any. */
export function codeSounds(code: unknown): { recordings: string[]; files: string[] } {
  if (typeof code !== 'string' || !/\bsample\s*\(/.test(code)) return { recordings: [], files: [] }
  const recordings = recordingNames().filter((name) => new RegExp(`['"\`]${name}['"\`/]`).test(code))
  const files = FILES.flatMap((pattern) => [...code.matchAll(pattern)].map((m) => cleanPath(m[1]!.trim()))).filter((f) => !f.includes('${') && isSoundFile(f))
  return { recordings, files: [...new Set(files)].sort() }
}

/** The sound files of the project that a song's instruments play. The song must have its code (`withSongCode`). */
export function songSoundFiles(song: unknown): string[] {
  const list = (song as { instruments?: unknown } | null)?.instruments
  if (!list || typeof list !== 'object') return []
  return [...new Set(Object.values(list).flatMap((i) => ((i as { type?: unknown } | null)?.type === 'code' ? codeSounds((i as { code?: unknown }).code).files.filter(insideProject) : [])))]
}

/** The song with a hash of every sound file its instruments play (null: missing), so its audio is made again when one changes. */
export function withSongSounds<T>(song: T, hash: (file: string) => string | null): T {
  if (!songSoundFiles(song).length) return song
  const { instruments } = song as { instruments: Record<string, unknown> }
  return {
    ...song,
    instruments: Object.fromEntries(Object.entries(instruments).map(([name, i]) => {
      const files = songSoundFiles({ instruments: { i } })
      if (!files.length) return [name, i]
      return [name, { ...(i as object), sounds: Object.fromEntries(files.flatMap((file) => { const found = hash(file); return found ? [[file, found]] : [] })) }]
    })),
  }
}

/** How `audio.sample` is asked for a sound. */
export interface SampleOptions {
  /** The pitch it should have: `note.midi`, or a name like "E2" (which follows the song's key). */
  note?: number | string
  /** Which drum of a kit, when the name does not say it. */
  piece?: string
  /** How hard it was played, 0..1: picks the recording nearest to it. Set the loudness yourself. */
  velocity?: number
  /** Which of the takes of that note (0, 1, 2 …). Left out: another one every time. */
  take?: number
  /** "mute": the palm on the strings. "dead": strings that are only touched. */
  how?: string
  /** Of a file: the pitch it was recorded at, so `note` can tune it. */
  root?: number | string
}

const gap = (zone: RecordedNote, velocity: number): number => Math.abs(zone.level - velocity)

/** The recording that fits best: nearest in pitch, then in how hard it was played, then the take. */
export function pickZone(name: string, options: { midi?: number; piece?: string; velocity: number; turn(key: string): number }): RecordedNote {
  const zones = recordedZones(name)
  if (!zones) throw new Error(`There is no recording "${name}". There are: ${recordingNames().join(', ')}.`)
  let near: readonly RecordedNote[]
  if (zones[0]?.piece) {
    near = zones.filter((z) => z.piece === options.piece)
    if (!near.length) throw new Error(`"${name}" has no "${options.piece ?? ''}". Its drums: ${[...new Set(zones.map((z) => z.piece))].join(', ')}. Write sample("${name}/${zones[0].piece}").`)
  } else {
    const { midi } = options
    if (midi === undefined || !Number.isFinite(midi)) throw new Error(`Say which note of "${name}": sample("${name}", { note: note.midi }).`)
    const best = zones.reduce((a, b) => (Math.abs(b.note! - midi) < Math.abs(a.note! - midi) - 0.2 ? b : a))
    near = zones.filter((z) => Math.abs(z.note! - best.note!) < 0.5)
  }
  const least = Math.min(...near.map((z) => gap(z, options.velocity)))
  const fit = near.filter((z) => gap(z, options.velocity) < least + 0.01)
  const turn = options.turn(`${name}/${fit[0]!.piece ?? Math.round(fit[0]!.note!)}`)
  return fit[((turn % fit.length) + fit.length) % fit.length]!
}
