/** Access to the mounted board canvas from outside React (agent tools, commands, the detail panel). */
import type { Point } from '@shared/board-layout'

export interface BoardCanvasHandle {
  /** Moves the camera to show these cards (all cards when omitted). */
  frame(ids?: readonly string[], options?: { animate?: boolean; maxZoom?: number }): void
  /** Brings a card into view without zooming, if it is not visible. */
  reveal(id: string, attempt?: number): void
  /** Board point at the middle of the visible area. */
  center(): Point
  /** Board point under the pointer, when it is over the canvas. */
  pointer(): Point | null
  /** Moves keyboard focus to the canvas. */
  focus(): void
}

let current: BoardCanvasHandle | null = null

export function setBoardCanvasHandle(handle: BoardCanvasHandle | null): void {
  current = handle
}

export function getBoardCanvasHandle(): BoardCanvasHandle | null {
  return current
}
