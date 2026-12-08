/**
 * The paused game teaches its depth at the moment it is useful (design §4,
 * "Learning"): Alt+click when something is behind, clicking again into a
 * copy, looking around. A short line at the bottom (the viewport's hint
 * line), each lesson a couple of times at most, never two at once.
 */
import { hintStore } from '@/world/hint'

const KEY = 'foliage.pauseEdit.hints'
/** Times each lesson shows. */
const TIMES = 2
const SHOW_MS = 4200

let timer: ReturnType<typeof setTimeout> | undefined
let showing: string | null = null

function counts(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** Shows `text` for lesson `id` unless it was shown enough times already. Returns whether it showed. */
export function teach(id: string, text: string): boolean {
  const seen = counts()
  if ((seen[id] ?? 0) >= TIMES || showing) return false
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...seen, [id]: (seen[id] ?? 0) + 1 }))
  } catch {
    // Storage unavailable: shown this time anyway.
  }
  showing = id
  hintStore.getState().show(text)
  clearTimeout(timer)
  timer = setTimeout(stopTeaching, SHOW_MS)
  return true
}

/** Shows `text` now (in place of a lesson showing), every time: an answer to what was just done. */
export function say(text: string, ms = SHOW_MS): void {
  showing = 'say'
  hintStore.getState().show(text)
  clearTimeout(timer)
  timer = setTimeout(stopTeaching, ms)
}

/** The lesson line goes (Continue, Stop). */
export function stopTeaching(): void {
  clearTimeout(timer)
  if (showing) hintStore.getState().hide()
  showing = null
}
