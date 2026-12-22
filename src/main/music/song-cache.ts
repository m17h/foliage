/**
 * The rendered songs of the open project: `.foliage/music/` holds, per song file, one description
 * (`<id>.json`) and its audio (shared/music/rendered). The editor's renderer makes them and hands
 * them over here; the game origin serves them as `songs/<file>` and an export copies them. A cache:
 * deleting the folder only means rendering again.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { PROJECT_DATA_DIR } from '@shared/project'
import { SOUND_HASH, songSoundFiles, withSongSounds } from '@shared/music/code/sounds'
import { validateSong } from '@shared/music/format'
import { songSources, type SoundSource } from '@shared/music/sources'
import { isSongRender, SONG_CACHE_FILE, SONG_CACHE_FOLDER, songAudioKey, songCodeFiles, songRenderId, withSongCode, type SongRender } from '@shared/music/rendered'

export interface SongAudioFile {
  name: string
  data: Uint8Array
}

const folderOf = (projectRoot: string): string => join(projectRoot, PROJECT_DATA_DIR, SONG_CACHE_FOLDER)

/** The cached file by its name, or null for a name the cache never has. */
export function songCachePath(projectRoot: string, name: string): string | null {
  return SONG_CACHE_FILE.test(name) ? join(folderOf(projectRoot), name) : null
}

async function put(folder: string, name: string, data: string | Uint8Array): Promise<void> {
  const temp = join(folder, `.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await writeFile(temp, data, { flag: 'wx' })
    await rename(temp, join(folder, name))
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

/** Writes a render: the audio first, the description last, then the audio it replaces goes. */
export async function saveSongRender(projectRoot: string, render: SongRender, files: readonly SongAudioFile[]): Promise<void> {
  const id = songRenderId(render.song)
  if (!isSongRender(render) || render.stems.some((stem) => !files.some((f) => f.name === stem.file) || !stem.file.startsWith(`${id}.`))) throw new Error('That is not a rendered song.')
  const folder = folderOf(projectRoot)
  await mkdir(folder, { recursive: true })
  // Rendered again from the song file at any time, so it never belongs in the project's history.
  await writeFile(join(folder, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => undefined)
  for (const { file } of render.stems) await put(folder, file, files.find((f) => f.name === file)!.data)
  await put(folder, `${id}.json`, JSON.stringify(render))
  const kept = new Set(render.stems.map((s) => s.file))
  for (const name of await readdir(folder)) if (name.startsWith(`${id}.`) && name.endsWith('.ogg') && !kept.has(name)) await rm(join(folder, name), { force: true }).catch(() => undefined)
}

/** Forgets the renders of songs that are gone. */
export async function pruneSongRenders(projectRoot: string, songs: readonly string[]): Promise<void> {
  const ids = new Set(songs.map(songRenderId))
  for (const name of await readdir(folderOf(projectRoot)).catch(() => [])) {
    if (SONG_CACHE_FILE.test(name) && !ids.has(name.slice(0, name.indexOf('.')))) await rm(join(folderOf(projectRoot), name), { force: true }).catch(() => undefined)
  }
}

/** A file of the project; null when it is missing or outside. */
async function readInside(projectRoot: string, file: string): Promise<Buffer | null> {
  const absolute = resolve(projectRoot, file)
  const inside = relative(projectRoot, absolute)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
  return readFile(absolute).catch(() => null)
}

/** A song with the code of its instruments and a hash of the sound files that code plays: its audio depends on both. */
async function withCode(projectRoot: string, song: unknown): Promise<unknown> {
  const code = new Map<string, string>()
  for (const file of songCodeFiles(song)) {
    const text = await readInside(projectRoot, file)
    if (text) code.set(file, text.toString('utf8'))
  }
  const whole = withSongCode(song, (file) => code.get(file) ?? null)
  const sounds = new Map<string, string>()
  for (const file of songSoundFiles(whole)) {
    const bytes = await readInside(projectRoot, file)
    if (bytes) sounds.set(file, createHash('sha256').update(bytes).digest('hex').slice(0, SOUND_HASH))
  }
  return withSongSounds(whole, (file) => sounds.get(file) ?? null)
}

export interface ReadySong {
  render: SongRender
  /** The files to carry, by name and place on disk. */
  files: { name: string; absolute: string }[]
  /** False when the song changed after it was rendered. */
  fresh: boolean
  /** Its name and the recordings it plays, for the credits of an export. */
  name: string
  sources: SoundSource[]
}

/** What the game needs to play a song, or null when it has never been rendered. */
export async function readSongRender(projectRoot: string, song: string): Promise<ReadySong | null> {
  const folder = folderOf(projectRoot)
  const id = songRenderId(song)
  try {
    const render: unknown = JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8'))
    if (!isSongRender(render)) return null
    const present = new Set(await readdir(folder))
    if (render.stems.some((s) => !present.has(s.file))) return null
    const written = await withCode(projectRoot, JSON.parse(await readFile(join(projectRoot, ...song.split('/')), 'utf8')))
    const parsed = validateSong(written)
    return {
      render,
      files: [`${id}.json`, ...render.stems.map((s) => s.file)].map((name) => ({ name, absolute: join(folder, name) })),
      fresh: render.key === songAudioKey(written),
      name: (parsed.ok && parsed.doc.name) || (song.split('/').pop() ?? song).replace(/\.song\.json$/i, ''),
      sources: parsed.ok ? songSources(parsed.doc).sources : [],
    }
  } catch {
    return null
  }
}
