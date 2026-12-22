/**
 * The files of instruments written as code. A song names its file (`"file": "music/x.js"`); what
 * renders or compares a song needs the code in it, so its audio is made again when only the code
 * changed. Files are read once and again when they change.
 */
import { songCodeFiles, withSongCode } from '@shared/music/rendered'
import { readProjectText } from '@/lib/project-files'

const files = new Map<string, string | null>()

/** Forgets a file that changed (null: all of them, for another project). */
export function forgetSongCode(file: string | null): void {
  if (file === null) files.clear()
  else files.delete(file)
}

/** The song with the code of its instruments as far as it has been read: for comparing versions. */
export const songWithCode = <T>(song: T): T => withSongCode(song, (file) => files.get(file) ?? null)

/** The song with the code of its instruments, read when it has not been yet. */
export async function loadSongCode<T>(song: T): Promise<T> {
  for (const file of songCodeFiles(song)) if (!files.has(file)) files.set(file, await readProjectText(file))
  return songWithCode(song)
}
