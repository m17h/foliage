/**
 * Swapping one drum kit for another keeps the pattern: a piece the new kit does not have is played
 * by its closest one. The song file keeps its own rows, so going back to the old kit loses nothing.
 */
import type { SongPart } from './format'

const CLOSEST: Record<string, readonly string[]> = {
  kick: ['bass-drum', 'taiko', 'cajon-low', 'conga-low'],
  'bass-drum': ['kick', 'taiko', 'cajon-low'],
  taiko: ['tom-low', 'bass-drum', 'frame-drum', 'kick'],
  'taiko-low': ['taiko', 'bass-drum', 'tom-low', 'kick'],
  gong: ['crash', 'cymbal-swell', 'open-hat'],
  timpani: ['tom-mid', 'tom-high', 'tom-low', 'kick'],
  snare: ['clap', 'cajon-high', 'claps', 'rim'],
  'snare-roll': ['snare', 'clap', 'claps'],
  clap: ['claps', 'snare', 'rim'],
  claps: ['clap', 'snare', 'rim'],
  rim: ['claves', 'woodblock', 'clap', 'snare'],
  claves: ['rim', 'woodblock', 'clap'],
  woodblock: ['claves', 'rim', 'closed-hat'],
  'closed-hat': ['shaker', 'tambourine', 'woodblock'],
  'pedal-hat': ['closed-hat', 'shaker', 'tambourine'],
  shaker: ['closed-hat', 'tambourine', 'woodblock'],
  tambourine: ['shaker', 'closed-hat', 'woodblock'],
  'sleigh-bells': ['tambourine', 'shaker', 'closed-hat'],
  'open-hat': ['crash', 'tambourine', 'closed-hat', 'woodblock'],
  ride: ['closed-hat', 'tambourine', 'triangle', 'shaker'],
  'ride-bell': ['triangle', 'ride', 'open-hat', 'closed-hat'],
  triangle: ['ride-bell', 'chimes', 'open-hat'],
  crash: ['cymbal-swell', 'open-hat', 'sleigh-bells'],
  'cymbal-swell': ['crash', 'open-hat'],
  'tom-floor': ['tom-low', 'taiko', 'tom-mid', 'kick'],
  'crash-2': ['crash', 'cymbal-swell', 'open-hat'],
  china: ['crash', 'gong', 'open-hat'],
  'tom-low': ['tom-floor', 'taiko', 'conga-low', 'tom-mid', 'tom-high', 'kick'],
  'tom-mid': ['tom-low', 'conga-high', 'tom-high', 'timpani', 'taiko', 'snare'],
  'tom-high': ['tom-mid', 'bongo-high', 'tom-low', 'timpani', 'snare'],
  'conga-low': ['tom-low', 'taiko', 'kick'],
  'conga-high': ['tom-high', 'tom-low', 'taiko', 'snare'],
  'conga-slap': ['rim', 'snare', 'woodblock'],
  'bongo-low': ['tom-mid', 'tom-high', 'woodblock', 'rim'],
  'bongo-high': ['tom-high', 'woodblock', 'rim'],
  'cajon-low': ['kick', 'bass-drum'],
  'cajon-high': ['snare', 'clap', 'rim'],
  'darbuka-low': ['tom-low', 'taiko', 'kick'],
  'darbuka-high': ['rim', 'woodblock', 'snare'],
  'frame-drum': ['taiko', 'tom-low', 'kick'],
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
