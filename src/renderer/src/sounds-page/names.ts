/** What the project's sounds are called: songs and recipes hold their own names, the sound book holds those of audio files, and built-in sounds have theirs. */
import { isSongRef } from '@shared/music/rendered'
import { isBuiltinSound } from '@shared/sound/format'
import type { SoundBook } from '@shared/sound/book'
import { builtinSound } from '@shared/sound/library'
import { soundBook, soundFilesStore, useSoundFiles, type SoundEntry } from './store'

/** "assets/sfx/coin_pickup-02.wav" -> "coin_pickup-02". */
export const fileTitle = (ref: string): string => (ref.split('/').pop() ?? ref).replace(/\.(?:sound|song)\.json$/i, '').replace(/\.[^.]+$/, '')

export function nameOfSound(ref: string, files: Record<string, SoundEntry>, book: SoundBook = soundBook(files)): string {
  const given = book.names[ref]
  if (given) return given
  if (isBuiltinSound(ref)) return builtinSound(ref.slice(8))?.name ?? ref.slice(8)
  const own = files[ref]?.doc?.name
  return typeof own === 'string' && own.trim() ? own : fileTitle(ref)
}

/** The name of a sound now. */
export const soundName = (ref: string): string => nameOfSound(ref, soundFilesStore.getState().files)
/** The name of a sound, following renames. */
export const useSoundName = (ref: string): string => useSoundFiles((s) => nameOfSound(ref, s.files))
export const isSong = isSongRef
