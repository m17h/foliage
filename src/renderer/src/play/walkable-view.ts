/**
 * Play menu › Show walkable area: the navmesh of a 3D scene drawn over the
 * running game (runtime/nav/overlay.ts), so you can see why an enemy can't
 * reach somewhere. Kept on for later Play sessions until turned off; Claude's
 * "navmesh" pictures turn it on for a moment without changing the menu.
 */
import { create } from 'zustand'

interface WalkableViewState {
  /** The user turned it on (Play menu). */
  shown: boolean
}

export const useWalkableView = create<WalkableViewState>(() => ({ shown: false }))

/** Claude asked for a "navmesh" picture: on while it is taken. */
let forCapture = false

/** What the game should draw now. */
export function walkableWanted(): boolean {
  return useWalkableView.getState().shown || forCapture
}

export function setWalkableForCapture(on: boolean): void {
  forCapture = on
}
