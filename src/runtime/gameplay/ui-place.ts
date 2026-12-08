/**
 * Code-made UI placed by hand: `game.addUI` elements are tagged with the
 * object and behavior that made them and their number (`data-ui-owner`,
 * `data-ui-behavior`, `data-ui-index`), and an object's `uiPlace` component
 * (shared/gameplay/ui-place.ts) moves and sizes them with the CSS `translate`
 * and `scale` properties, which leave the code's own `transform` alone. Runs
 * in every game (exported ones too): the places are part of the scene.
 */
import { uiPlaceKey, uiPlaceOf, type UiPlace } from '@shared/gameplay/ui-place'

/** CSS `transform-origin` for a place's anchor. */
const ORIGINS: Record<UiPlace['at'], string> = {
  'top-left': 'left top',
  top: 'center top',
  'top-right': 'right top',
  left: 'left center',
  center: 'center center',
  right: 'right center',
  'bottom-left': 'left bottom',
  bottom: 'center bottom',
  'bottom-right': 'right bottom',
  auto: 'center center',
}

/** What the code had set for the origin before a place changed it (put back when the place goes). */
const ownOrigin = new WeakMap<HTMLElement, string>()

/** Tags an element added with `game.addUI` (owner: the object id, "" for the game's own code). */
export function tagCodeUi(element: HTMLElement, owner: string, behavior: string, index: number): void {
  element.dataset.uiOwner = owner
  element.dataset.uiBehavior = behavior
  element.dataset.uiIndex = String(index)
}

/** Moves and sizes one element by a place (null: as the code made it). `view`: the game view's size in CSS pixels. */
export function applyUiPlace(element: HTMLElement, place: UiPlace | null, view: { width: number; height: number }): void {
  const style = element.style
  if (!style) return
  const plain = !place || (place.x === 0 && place.y === 0 && place.size === 1)
  if (plain) {
    if (element.dataset.uiPlaced === undefined) return
    style.translate = ''
    style.scale = ''
    if (ownOrigin.has(element)) style.transformOrigin = ownOrigin.get(element)!
    ownOrigin.delete(element)
    delete element.dataset.uiPlaced
    return
  }
  const dx = Math.round((place.x / 100) * view.width)
  const dy = Math.round((-place.y / 100) * view.height)
  style.translate = dx || dy ? `${dx}px ${dy}px` : ''
  style.scale = place.size !== 1 ? String(place.size) : ''
  if (place.size !== 1) {
    if (!ownOrigin.has(element)) ownOrigin.set(element, style.transformOrigin ?? '')
    style.transformOrigin = ORIGINS[place.at]
  } else if (ownOrigin.has(element)) {
    style.transformOrigin = ownOrigin.get(element)!
    ownOrigin.delete(element)
  }
  element.dataset.uiPlaced = ''
}

/** Places every code-made element of an object as its `uiPlace` says (`root`: the game's UI layer). */
export function placeCodeUi(root: HTMLElement, owner: { id: string; components: Readonly<Record<string, unknown>> }, view: { width: number; height: number }): void {
  const places = uiPlaceOf(owner.components)
  for (const element of codeUiOf(root, owner.id)) {
    const behavior = element.dataset.uiBehavior ?? ''
    const index = Number(element.dataset.uiIndex)
    applyUiPlace(element, places?.[uiPlaceKey(behavior, index)] ?? null, view)
  }
}

/** The elements an object's behaviors added with `game.addUI`. */
export function codeUiOf(root: HTMLElement, owner: string): HTMLElement[] {
  if (typeof root.querySelectorAll !== 'function') return []
  return [...root.querySelectorAll<HTMLElement>('[data-ui-owner]')].filter((e) => e.dataset.uiOwner === owner)
}
