/** What songs and sounds of every kind have in common: made by a program, from tracks, from a recipe or from files. */
import { hashText, songAudioKey } from '../music/rendered'
import { isProgram } from './format'
import { NOT_IN_AUDIO, programAudioKey } from './frame'

/** What the audio of a song or sound depends on. `doc`: as written, with the code it needs in it. */
export function anyAudioKey(ref: string, doc: unknown): string {
  if (isProgram(doc)) return programAudioKey(doc)
  if (!ref.toLowerCase().endsWith('.sound.json')) return songAudioKey(doc)
  const rest: Record<string, unknown> = { ...(doc as Record<string, unknown>) }
  for (const name of NOT_IN_AUDIO) if (name !== 'variation') delete rest[name]
  return hashText(`s${JSON.stringify(rest)}`)
}

/** Whether the editor renders its audio ahead of time: every song, and sounds made by a program. */
export const isRendered = (ref: string, doc: unknown): boolean => ref.toLowerCase().endsWith('.song.json') || isProgram(doc)
