/**
 * The view a player has of the game: pictures the AI judges are laid out at this size, whatever the
 * shape of the editor's game panel (main/game/picture-layout.ts), and an exported game opens in a
 * window of it. Sizes are CSS pixels.
 */
export interface ViewSize {
  width: number
  height: number
}

export const PLAYER_VIEW: Readonly<ViewSize> = { width: 1280, height: 720 }

/** "panel": the game's panel in the editor as the person sees it now. */
export type PictureSize = 'panel' | ViewSize

const MIN = 160
const MAX = 4096
/** What a picture size looks like when written ("390x844"). */
export const VIEW_SIZE_PATTERN = /^\s*(\d{2,4})\s*[x×*]\s*(\d{2,4})\s*$/i

/** "390x844" or "panel"; null when it is neither. Sizes out of range are brought into it, keeping their shape where possible. */
export function parsePictureSize(text: string): PictureSize | null {
  if (text.trim().toLowerCase() === 'panel') return 'panel'
  const m = VIEW_SIZE_PATTERN.exec(text)
  if (!m) return null
  return saneViewSize({ width: Number(m[1]), height: Number(m[2]) })
}

export function saneViewSize(size: ViewSize): ViewSize {
  const { width, height } = size
  if (!(width > 0) || !(height > 0)) return { ...PLAYER_VIEW }
  const k = Math.min(1, MAX / Math.max(width, height)) * Math.max(1, MIN / Math.min(width, height))
  const fit = (v: number) => Math.min(MAX, Math.max(MIN, Math.round(v * k)))
  return { width: fit(width), height: fit(height) }
}

export const sameSize = (a: ViewSize, b: ViewSize): boolean => Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1
