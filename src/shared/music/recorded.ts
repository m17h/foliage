/**
 * Recorded instruments: real notes of a piano, strings, winds, brass, bells and drums, made from
 * public-domain recordings by scripts/music-samples (which names the sources). The audio is only
 * loaded where a song is rendered (the editor's worker, src/renderer/src/music/recordings.ts); where
 * it is not there, the instrument's synthesized stand-in plays.
 */
import list from './recorded.json'

export interface RecordedNote {
  /** MIDI note, with cents: 60.04. */
  note?: number
  /** The pitch an ear hears, where that is not `note` (measured by scripts/music-samples/ear.mjs). Older songs play by `note`. */
  ear?: number
  /** The drum it is, in a set of drums. */
  piece?: string
  /** How hard it was played, 0..1. */
  level: number
  /** First sample in the set's audio, and how many. */
  at: number
  length: number
  /** Brings every note to the same loudness. */
  gain: number
  /** Held notes go round between these two samples (counted from `at`). */
  loop?: [number, number]
  /** Seconds until a held note speaks. */
  attack?: number
}

export interface Recording {
  /** Bowed or blown: lasts as long as the note is held. */
  held: boolean
  zones: RecordedNote[]
  left: Int16Array
  right: Int16Array
}

const SETS = list as unknown as Record<string, { held: boolean; zones: RecordedNote[] }>
const loaded = new Map<string, Recording>()

export const recordingNames = (): string[] => Object.keys(SETS)
/** Every note or hit of a set, with its place in the set's audio (also where that is not loaded). */
export const recordedZones = (name: string): readonly RecordedNote[] | undefined => (Object.hasOwn(SETS, name) ? SETS[name]!.zones : undefined)
export const recording = (name: string): Recording | undefined => loaded.get(name)

/** Decoded audio in the 16 bits a set is kept in. */
export const recordedSamples = (audio: Float32Array): Int16Array<ArrayBuffer> => {
  const out = new Int16Array(audio.length)
  for (let i = 0; i < audio.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i]! * 32767)))
  return out
}

/** Hands over the decoded audio of a set, at 48 kHz (`right` null: one channel). */
export function provideRecording(name: string, left: Float32Array, right: Float32Array | null): void {
  const set = SETS[name]
  if (!set) throw new Error(`There is no recording "${name}".`)
  const l = recordedSamples(left)
  loaded.set(name, { ...set, left: l, right: right ? recordedSamples(right) : l })
}
