/**
 * Rendered songs: what the game plays. The editor renders every `*.song.json` in the background and
 * keeps the audio in the project's `.foliage/music/` (a cache: it can always be made again); an
 * export carries it as `songs/`. The game page asks for `songs/<id>.json` (this description), then
 * for the audio files it names. No music engine is needed to play a song.
 */

/** Goes up when songs render differently, so every cached render is made again. */
export const SONG_RENDER_VERSION = 2
/** Folder in the project's `.foliage` folder. */
export const SONG_CACHE_FOLDER = 'music'
/** Where the game page finds them: `songs/<file>` next to `project/<file>`. */
export const SONG_ROUTE = 'songs'
/** File names the cache holds; anything else is never written or served. */
export const SONG_CACHE_FILE = /^[a-z0-9-]{1,80}(?:\.[0-9a-f]{16}-[0-9]{1,3}\.ogg|\.json)$/

/** Whether a sound reference is a song file. */
export const isSongRef = (path: string): boolean => path.toLowerCase().endsWith('.song.json')

export interface SongStemFile {
  /** The layer's name; '' always plays. */
  layer: string
  file: string
}

export interface SongRender {
  version: number
  /** The song file it was made from. */
  song: string
  /** What the audio depends on (`songAudioKey`): another key means the render is out of date. */
  key: string
  /** Seconds of one round (a loop's exact length; a song that plays once, with its last notes ringing). */
  seconds: number
  /** Seconds that play once before the loop's start; left out: all of it goes round. */
  intro?: number
  /** With an intro: seconds of the loop's start that follow the end once more, with the end still ringing over them. */
  again?: number
  /** Seconds of the loop's own end before it starts (and of its start after it ends), so the seam is clean. */
  lead: number
  loop: boolean
  barSeconds: number
  sections: { name: string; start: number; end: number }[]
  stems: SongStemFile[]
  /** The parts of a song made by a program, as it named them. */
  parts?: string[]
  /** Lowest and highest sample of 240 slices of the song, -1..1, for a waveform. */
  peaks: number[]
  /** Integrated loudness, LUFS. */
  loudness: number
}

/** 64 bits of FNV-like hash as 16 hex characters: names files, protects nothing. */
export function hashText(text: string, seed = 0): string {
  let a = 0x811c9dc5 ^ seed
  let b = 0x1b873593 ^ seed
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995)
    b ^= b >>> 13
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

/** 128 bits of it, for a cache that holds thousands of tracks for a long time. */
export const longHash = (text: string): string => hashText(text) + hashText(text, 0x5f3759df)

/** The cache name of a song or sound file: "music/Lantern street.song.json" -> "lantern-street-1a2b3c4d". */
export function songRenderId(path: string): string {
  const clean = path.replaceAll('\\', '/')
  const base = (clean.split('/').pop() ?? clean).replace(/\.(?:song|sound)\.json$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'song'
  return `${base}-${hashText(clean.toLowerCase()).slice(0, 8)}`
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

/** What a song's audio depends on: everything in the file except its name, notes about it, how loud the game plays it and what was set by hand. */
export function songAudioKey(song: unknown): string {
  const { name: _name, description: _description, volume: _volume, hand: _hand, layers, ...audio } = (song ?? {}) as Record<string, unknown>
  const names = Array.isArray(layers) ? layers.map((l) => (l as { name?: unknown } | null)?.name) : []
  return hashText(`${SONG_RENDER_VERSION}${JSON.stringify([audio, names])}`)
}

/** Where in its audio (seconds) a rendered loop goes round. */
export function loopSpan({ lead, seconds, intro = 0, again = 0 }: Pick<SongRender, 'lead' | 'seconds' | 'intro' | 'again'>): { start: number; end: number } {
  return { start: lead + intro + again, end: lead + seconds + again }
}

export function isSongRender(value: unknown): value is SongRender {
  const v = value as Partial<SongRender> | null
  return !!v && typeof v === 'object' && typeof v.key === 'string' && typeof v.seconds === 'number' && v.seconds > 0 && Array.isArray(v.stems) && v.stems.length > 0 &&
    v.stems.every((s) => typeof s?.file === 'string' && SONG_CACHE_FILE.test(s.file)) && Array.isArray(v.sections)
}
