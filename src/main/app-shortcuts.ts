/**
 * Keys the main process forwards to the editor page (`app:shortcut`) because
 * the page cannot hear them everywhere: the running game's frame keeps its
 * keys to itself, so F6 must pause a game that has the keyboard, and F8 must
 * let the player point at what they just saw.
 */
import type { AppShortcut } from '@shared/ipc'

/** Play keys (F5 play or stop, F6 pause or continue, F7 step, Shift+F5 restart) and F8 (point at something for the AI), by key and Shift. */
export function playShortcut(input: { key: string; shift: boolean; control: boolean; meta: boolean; alt: boolean }): AppShortcut | null {
  if (input.control || input.meta || input.alt) return null
  if (input.key === 'F5') return input.shift ? 'play.restart' : 'play.toggle'
  if (input.shift) return null
  if (input.key === 'F6') return 'play.pause'
  if (input.key === 'F7') return 'play.step'
  if (input.key === 'F8') return 'agent.point'
  return null
}
