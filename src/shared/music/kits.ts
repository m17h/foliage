/**
 * Swapping one drum kit for another keeps the pattern: a piece the new kit does not have is played
 * by its closest one. The song file keeps its own rows, so going back to the old kit loses nothing.
 */
import type { SongPart } from './format'

const CLOSEST: Record<string, readonly string[]> = {
  kick: ['bass-drum', 'taiko'],
  'bass-drum': ['kick', 'taiko'],
  taiko: ['tom-low', 'bass-drum', 'kick'],
  timpani: ['tom-mid', 'tom-high', 'tom-low', 'kick'],
  snare: ['clap', 'rim'],
  clap: ['snare', 'rim'],
  rim: ['woodblock', 'clap', 'snare'],
  woodblock: ['rim', 'closed-hat'],
  'closed-hat': ['shaker', 'woodblock'],
  shaker: ['closed-hat', 'woodblock'],
  'open-hat': ['crash', 'closed-hat', 'woodblock'],
  crash: ['cymbal-swell', 'open-hat'],
  'cymbal-swell': ['crash', 'open-hat'],
  'tom-low': ['taiko', 'tom-mid', 'tom-high', 'kick'],
  'tom-mid': ['tom-low', 'tom-high', 'timpani', 'snare'],
  'tom-high': ['tom-mid', 'tom-low', 'timpani', 'snare'],
}

/** The part as a kit with these pieces can play it; two rows on one piece become two parts. `bars`: length of one round. */
export function fitKit(part: SongPart, pieces: ReadonlySet<string>, bars: number): SongPart[] {
  if (part.kind !== 'steps' || Object.keys(part.rows).every((row) => pieces.has(row) || !CLOSEST[row])) return [part]
  const parts: Record<string, string>[] = []
  for (const [row, steps] of Object.entries(part.rows)) {
    const piece = pieces.has(row) ? row : (CLOSEST[row]?.find((p) => pieces.has(p)) ?? row)
    const free = parts.find((rows) => !(piece in rows))
    if (free) free[piece] = steps
    else parts.push({ [piece]: steps })
  }
  return parts.map((rows) => ({ ...part, rows, bars: part.bars ?? bars }))
}
