/**
 * The project's sound book (`sounds/sounds.json`, format `foliage.sounds`): what the Sounds page
 * keeps that no other file holds.
 *
 *   {
 *     "format": "foliage.sounds", "version": 1,
 *     "names": { "assets/sfx/jump07.wav": "Frog jump" },
 *     "swaps": { "builtin:coin": { "to": "assets/sfx/my-coin.wav", "gain": -3.5 } },
 *     "creditFree": true
 *   }
 *
 * A swap replaces a sound everywhere at once: scenes, objects, behaviors, effects and game code go
 * on asking for `builtin:coin` and hear the other one, with the original's volume, loudness group,
 * reach and looping. Taking the entry away puts the original back.
 */
import { z } from 'zod'
import { formatField } from '../naming'

export const SOUND_BOOK_FILE = 'sounds/sounds.json'
export const SOUND_BOOK_FORMAT = 'foliage.sounds'

export const SoundSwapSchema = z.object({
  /** What plays instead: `builtin:<id>`, a sound file, a song or an audio file. */
  to: z.string().min(1).max(500),
  /** Decibels that make it as loud as the original was. */
  gain: z.number().min(-40).max(40).default(0),
  /** The person's own volume for it (1: as loud as the original). */
  volume: z.number().min(0).max(2).default(1),
})
export type SoundSwap = z.infer<typeof SoundSwapSchema>

export const SoundBookSchema = z.object({
  format: formatField(SOUND_BOOK_FORMAT),
  version: z.literal(1).default(1),
  /** Names for audio files (songs and recipes hold their own). */
  names: z.record(z.string(), z.string().max(80)).default({}),
  swaps: z.record(z.string(), SoundSwapSchema).default({}),
  /** Offer only instruments whose recordings ask for no credit, to the person and to the AI. */
  creditFree: z.boolean().optional(),
})
export type SoundBook = z.infer<typeof SoundBookSchema>

export const EMPTY_SOUND_BOOK: SoundBook = { format: SOUND_BOOK_FORMAT, version: 1, names: {}, swaps: {} }

export type SoundBookResult = { ok: true; book: SoundBook } | { ok: false; error: string }

export function parseSoundBook(text: string): SoundBookResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `Not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  const parsed = SoundBookSchema.safeParse(value)
  if (!parsed.success) return { ok: false, error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('\n') }
  return { ok: true, book: parsed.data }
}

export function soundBookText(book: SoundBook): string {
  const sorted = <T>(map: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)))
  return `${JSON.stringify({ format: SOUND_BOOK_FORMAT, version: 1, names: sorted(book.names), swaps: sorted(book.swaps), ...(book.creditFree ? { creditFree: true } : {}) }, null, 2)}\n`
}

/** What plays for `ref`: itself, or what it was replaced with. One step only, so two sounds can trade places. */
export function swapFor(book: SoundBook | null | undefined, ref: string): SoundSwap | null {
  const swap = book?.swaps[ref]
  return swap && swap.to !== ref ? swap : null
}
