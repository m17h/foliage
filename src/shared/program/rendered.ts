/**
 * What the game plays of a sound made by a program: its takes (and, for a live slider, each take at
 * several values) as Ogg Opus in the cache of ../music/rendered, with this description beside them.
 * Songs made by a program have the same description as any song (`SongRender`).
 */
import { isSongRender, SONG_CACHE_FILE, type SongRender } from '../music/rendered'
import type { LiveSlider } from './format'

export interface SoundRender {
  version: number
  /** The sound file it was made from. */
  sound: string
  /** What the audio depends on (`programAudioKey`). */
  key: string
  loop: boolean
  /** Seconds of the first take; of a loop, its exact length. */
  seconds: number
  /** Seconds of the loop's own end before it starts (and of its start after it ends), so the seam is clean. */
  lead: number
  /** Files by take, then by step of the live slider (one without it). */
  takes: string[][]
  live?: {
    slider: string
    min: number
    max: number
    pitch?: LiveSlider['pitch']
    /** Two steps next to each other are nearly the same wave, so they fade into each other evenly. */
    alike?: boolean
  }
  /** The parts it has, as the program named them. */
  parts: string[]
  peaks: number[]
  /** Loudness, LUFS (of a short sound: its loudest 100 ms, dBFS). */
  loudness: number
}

export const isSoundRender = (value: unknown): value is SoundRender => {
  const v = value as Partial<SoundRender> | null
  return !!v && typeof v === 'object' && typeof v.sound === 'string' && typeof v.key === 'string' && typeof v.seconds === 'number' && v.seconds > 0 && Array.isArray(v.takes) && v.takes.length > 0 &&
    v.takes.every((steps) => Array.isArray(steps) && steps.length > 0 && steps.every((file) => typeof file === 'string' && SONG_CACHE_FILE.test(file)))
}

export type AnyRender = SongRender | SoundRender
/** The file it was made from. */
export const renderOf = (render: AnyRender): string => ('sound' in render ? render.sound : render.song)
export const renderFiles = (render: AnyRender): string[] => ('sound' in render ? render.takes.flat() : render.stems.map((s) => s.file))
export const isAnyRender = (value: unknown): value is AnyRender => isSoundRender(value) || isSongRender(value)
