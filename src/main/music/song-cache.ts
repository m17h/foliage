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
import { SONG_CACHE_FILE, SONG_CACHE_FOLDER, songAudioKey, songCodeFiles, songRenderId, withSongCode } from '@shared/music/rendered'
import { programCode, supply, programSoundFiles } from '@shared/program/code'
import { isProgram } from '@shared/program/format'
import { programAudioKey } from '@shared/program/frame'
import { isAnyRender, renderFiles, renderOf, type AnyRender } from '@shared/program/rendered'
import { programSources } from '@shared/program/sources'
import { readInside, readProgramFiles } from './packages'

export interface SongAudioFile {
  name: string
  data: Uint8Array
}

export const songCacheFolder = (projectRoot: string): string => join(projectRoot, PROJECT_DATA_DIR, SONG_CACHE_FOLDER)

/** The cached file by its name, or null for a name the cache never has. */
export function songCachePath(projectRoot: string, name: string): string | null {
  return SONG_CACHE_FILE.test(name) ? join(songCacheFolder(projectRoot), name) : null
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
export async function saveSongRender(projectRoot: string, render: AnyRender, files: readonly SongAudioFile[]): Promise<void> {
  if (!isAnyRender(render)) throw new Error('That is not a rendered song or sound.')
  const id = songRenderId(renderOf(render))
  const own = renderFiles(render)
  if (own.some((file) => !files.some((f) => f.name === file) || !file.startsWith(`${id}.`))) throw new Error('That is not a rendered song or sound.')
  const folder = songCacheFolder(projectRoot)
  await mkdir(folder, { recursive: true })
  // Rendered again from the song file at any time, so it never belongs in the project's history.
  await writeFile(join(folder, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => undefined)
  for (const file of own) await put(folder, file, files.find((f) => f.name === file)!.data)
  await put(folder, `${id}.json`, JSON.stringify(render))
  const kept = new Set(own)
  for (const name of await readdir(folder)) if (name.startsWith(`${id}.`) && name.endsWith('.ogg') && !kept.has(name)) await rm(join(folder, name), { force: true }).catch(() => undefined)
}

/** Forgets the renders of songs that are gone. */
export async function pruneSongRenders(projectRoot: string, songs: readonly string[]): Promise<void> {
  const ids = new Set(songs.map(songRenderId))
  for (const name of await readdir(songCacheFolder(projectRoot)).catch(() => [])) {
    if (SONG_CACHE_FILE.test(name) && !ids.has(name.slice(0, name.indexOf('.')))) await rm(join(songCacheFolder(projectRoot), name), { force: true }).catch(() => undefined)
  }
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

/** The frame of a program with its code, what that imports, and a hash of every sound file it plays. */
async function withProgram(projectRoot: string, frame: object): Promise<unknown> {
  const entry = programCode(frame)
  const code = entry ? await readProgramFiles(projectRoot, entry) : {}
  const sounds = new Map<string, string>()
  for (const file of programSoundFiles({ ...frame, $code: code })) {
    const bytes = await readInside(projectRoot, file)
    if (bytes) sounds.set(file, createHash('sha256').update(bytes).digest('hex').slice(0, SOUND_HASH))
  }
  return supply(frame, code, (file) => sounds.get(file) ?? null)
}

export interface ReadySong {
  render: AnyRender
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
  const folder = songCacheFolder(projectRoot)
  const id = songRenderId(song)
  try {
    const render: unknown = JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8'))
    if (!isAnyRender(render)) return null
    const present = new Set(await readdir(folder))
    const own = renderFiles(render)
    if (own.some((file) => !present.has(file))) return null
    const file: unknown = JSON.parse(await readFile(join(projectRoot, ...song.split('/')), 'utf8'))
    const files = [`${id}.json`, ...own].map((name) => ({ name, absolute: join(folder, name) }))
    const plain = (song.split('/').pop() ?? song).replace(/\.(?:song|sound)\.json$/i, '')
    if (isProgram(file)) {
      const whole = await withProgram(projectRoot, file as object)
      const { name } = file as { name?: unknown }
      return { render, files, fresh: render.key === programAudioKey(whole), name: typeof name === 'string' && name ? name : plain, sources: programSources(whole) }
    }
    const written = await withCode(projectRoot, file)
    const parsed = validateSong(written)
    return {
      render,
      files,
      fresh: render.key === songAudioKey(written),
      name: (parsed.ok && parsed.doc.name) || plain,
      sources: parsed.ok ? songSources(parsed.doc).sources : [],
    }
  } catch {
    return null
  }
}

/**
 * Whether a description in the cache (`<id>.json`) is of the song as it is written now. The game only gets
 * those: a song that changed while the project was closed is silent for a moment, never its old self.
 */
export async function isCurrentRender(projectRoot: string, name: string): Promise<boolean> {
  try {
    const render: unknown = JSON.parse(await readFile(join(songCacheFolder(projectRoot), name), 'utf8'))
    if (!isAnyRender(render)) return false
    const song = renderOf(render)
    return `${songRenderId(song)}.json` === name && (await readSongRender(projectRoot, song))?.fresh === true
  } catch {
    return false
  }
}
