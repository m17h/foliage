/**
 * The paused game's overlay while it is shown (overlay-engine.ts registers
 * itself), for commands and agent tools that act on it: frame the selection,
 * Look around, a view from a point.
 */
import type { Vec3 } from '@shared/scene'

export interface PauseEditHandle {
  /** F: looks at the selection (starts Look around). */
  frameSelection(): void
  /** C: Look around on or off (off: the game's own camera again). */
  setLookAround(on: boolean): void
  /** Look at `at` from `from` (or from the current direction), starting Look around (agent `view`). */
  viewFrom(at: Vec3, from?: Vec3): void
  /** Look around is on. */
  readonly lookingAround: boolean
  /** Scripted checks: where a world point is on the view (CSS px), and where the handles are. */
  screenOf(point: Vec3): { x: number; y: number; behind: boolean }
  handlePoints(): { pivot: { x: number; y: number }; x: { x: number; y: number }; y: { x: number; y: number }; z: { x: number; y: number } } | null
}

let current: PauseEditHandle | null = null

export function registerPauseEditHandle(handle: PauseEditHandle): () => void {
  current = handle
  return () => {
    if (current === handle) current = null
  }
}

export function getPauseEditHandle(): PauseEditHandle | null {
  return current
}
