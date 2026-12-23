/**
 * What a song (or a sound made by a program) needs besides its own file: the code of its instruments, and the project's sound files
 * that code plays. A song names its code (`"file": "music/x.js"`); what renders or compares a song
 * needs the text in it, and a hash of those sounds, so its audio is made again when only they
 * changed. Files are read once and again when they change.
 */
import { SOUND_HASH, songSoundFiles, withSongSounds, type HandedSound } from '@shared/music/code/sounds'
import { songCodeFiles, withSongCode } from '@shared/music/rendered'
import { inSixteenBits } from '@shared/music/code/rpc'
import { gatherProgram, programCode, programSoundFiles, supply } from '@shared/program/code'
import { isProgram } from '@shared/program/format'
import { isPackage } from '@shared/program/packages'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'

const files = new Map<string, string | null>()
const hashes = new Map<string, string | null>()

/** Forgets a file that changed (null: all of them, for another project). */
export function forgetSongCode(file: string | null): void {
  if (file === null) {
    files.clear()
    hashes.clear()
  } else {
    files.delete(file)
    hashes.delete(file)
  }
}

/** The text of a code file as it is now; an npm package comes as one script (null: not there). */
export const readCode = (file: string): Promise<string | null> => (isPackage(file) ? bridge.invoke('song:package', file) : readProjectText(file))

/** What a code file says now, in place of what was read before. */
export const rememberCode = (file: string, text: string | null): void => void files.set(file, text)

/** The text of a code file as last read (null: it is missing; undefined: not read yet). */
export const knownCode = (file: string): string | null | undefined => files.get(file)

/** A version of a song with the code it had then; what `code` leaves out, and its sounds, are the project's. */
export function songVersion<T>(song: T, code: Record<string, string>): T {
  if (isProgram(song)) return supply(song as T & object, programFiles(song, code).files, (file) => hashes.get(file) ?? null)
  return withSongSounds(withSongCode(song, (file) => code[file] ?? files.get(file) ?? null), (file) => hashes.get(file) ?? null)
}

/** The files of a program with everything it imports. */
function programFiles(doc: unknown, code: Record<string, string> = {}): ReturnType<typeof gatherProgram> {
  const entry = programCode(doc)
  return entry ? gatherProgram(entry, (file) => code[file] ?? files.get(file)) : { files: {}, unread: [], missing: [] }
}

/** The code files a song or sound is made with, as far as they are known. */
export const codeFilesOf = (doc: unknown): string[] => (isProgram(doc) ? Object.keys(programFiles(doc).files) : songCodeFiles(doc))
/** Whether all of its code has been read. */
export const codeIsRead = (doc: unknown): boolean => (isProgram(doc) ? !programFiles(doc).unread.length : songCodeFiles(doc).every((file) => files.get(file) !== undefined))

/** The song with its code and sounds as far as they have been read: for comparing versions. */
export const songWithCode = <T>(song: T): T => songVersion(song, {})

/** The code and sound files a song needs; its code must have been read. */
export function songNeeds(song: unknown): string[] {
  if (!isProgram(song)) return [...songCodeFiles(song), ...songSoundFiles(songWithCode(song))]
  // An import that is missing may be written next.
  const { files: code, missing } = programFiles(song)
  return [...Object.keys(code), ...missing, ...programSoundFiles(songWithCode(song))]
}

async function readBytes(file: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(projectFileUrl(file), { cache: 'no-store' })
    if (response.ok) return await response.arrayBuffer()
    await response.body?.cancel()
  } catch {
    // Missing.
  }
  return null
}

const hashOf = async (bytes: ArrayBuffer): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, SOUND_HASH)

/** The song with the code and sounds of its instruments, read when they have not been yet. `code`: files as they were in that version. */
export async function loadSongCode<T>(song: T, code: Record<string, string> = {}): Promise<T> {
  if (isProgram(song)) {
    for (let more = programFiles(song, code).unread; more.length; more = programFiles(song, code).unread) for (const file of more) files.set(file, await readCode(file))
  } else for (const file of songCodeFiles(song)) if (!files.has(file)) files.set(file, await readProjectText(file))
  for (const file of isProgram(song) ? programSoundFiles(songVersion(song, code)) : songSoundFiles(songVersion(song, code))) {
    if (hashes.has(file)) continue
    const bytes = await readBytes(file)
    hashes.set(file, bytes ? await hashOf(bytes) : null)
  }
  return songVersion(song, code)
}

/** Bytes of the largest sound file an instrument may play. */
const MOST_BYTES = 80 * 2 ** 20

/** A sound file of the project, decoded for the instrument sandbox. `id` is "path#hash", as the job names it. */
export async function decodeProjectSound(id: string): Promise<HandedSound> {
  const at = id.lastIndexOf('#')
  const file = id.slice(0, at)
  const bytes = await readBytes(file)
  if (!bytes) throw new Error(`${file} could not be read.`)
  if (bytes.byteLength > MOST_BYTES) throw new Error(`${file} is too large to play in an instrument (over ${MOST_BYTES / 2 ** 20} MB).`)
  if ((await hashOf(bytes)) !== id.slice(at + 1)) throw new Error(`${file} changed while the song was being made. Try again.`)
  let audio: AudioBuffer
  try {
    audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes)
  } catch {
    throw new Error(`${file} is not a sound this editor can read. Use a wav, mp3, ogg, flac or m4a file.`)
  }
  const left = audio.getChannelData(0)
  const stereo = audio.numberOfChannels > 1
  const { scale, L, R } = inSixteenBits(left, stereo ? audio.getChannelData(1) : left)
  return { scale, left: L, right: stereo ? R : null }
}
