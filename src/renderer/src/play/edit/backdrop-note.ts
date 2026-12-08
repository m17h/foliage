/**
 * The backdrop guess, shown when it matters (BUILD-PLAN 4g, "Rough edges, round 2"): a plain click
 * in the paused game that went through a backdrop says so, and why, with one click to change it:
 * "Ground is background, so clicks pass through · Make it clickable". Alt+click still selects it.
 *
 * "Make it clickable" writes the object's `backdrop: false` (remembered per object in the scene; the
 * game hears it at once through the bridge) and selects it, in one undo step. Things the game made
 * while running are not in the scene: the button only selects them.
 */
import type { BackdropWhy, PickHit } from '@shared/play'
import { findEntity } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { toggleBackdrop } from '@/world/commands'
import { pauseEditStore } from './store'

export interface BackdropNote {
  id: number
  at: number
  hit: PickHit
  why: BackdropWhy | 'scene'
}

let noteId = 0

/** A plain click went through this backdrop: show why, with the way to make it clickable. */
export function noteBackdrop(hit: PickHit, why: BackdropWhy | 'scene'): void {
  pauseEditStore.setState({ backdropNote: { id: ++noteId, at: Date.now(), hit, why } })
}

export function clearBackdropNote(): void {
  if (pauseEditStore.getState().backdropNote) pauseEditStore.setState({ backdropNote: null })
}

/** The note's words. */
export function backdropText(name: string): string {
  return `${name} is background, so clicks pass through`
}

/** Why (the tooltip), in plain words. */
export function backdropWhyText(why: BackdropWhy | 'scene'): string {
  const reason =
    why === 'marked' || why === 'scene' ? 'It is set as a backdrop'
      : why === 'ground' ? 'It is the ground'
        : why === 'layer' ? 'It is on a background or foreground layer'
          : why === 'behind' ? "It is drawn on another layer than the player's"
            : 'It covers most of the view'
  return `${reason}. Alt+click selects it anyway.`
}

/** The note's button: the object takes clicks from now on (kept in the scene), and is selected. */
export function makeClickable(note: BackdropNote): void {
  const scene = sceneStore.getState()
  const { hit } = note
  clearBackdropNote()
  if (!hit.inScene || !scene.doc || !findEntity(scene.doc, hit.id)) {
    // Made while playing: nothing to keep; select it as Alt+click would.
    scene.clearSelection()
    pauseEditStore.setState({ spawned: hit, ui: null, uiRect: null })
    return
  }
  // The flag may sit on what it hangs from (a backdrop group): the object itself says no.
  toggleBackdrop([hit.id], false)
  pauseEditStore.setState({ spawned: null, ui: null, uiRect: null, backdrops: { ...pauseEditStore.getState().backdrops, [hit.id]: false } })
  sceneStore.getState().select(hit.id, 'replace')
}
