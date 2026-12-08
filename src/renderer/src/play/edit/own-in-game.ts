/**
 * "Make this screen my own" from the paused game (the offer, the inspector,
 * the first drag of a built-in button's handle): the same piece stays
 * selected, now a part of the new UI document, and undo / redo of that step
 * move the selection with it (back to the built-in piece, and to the
 * document's again), so nothing is left pointing at a file that went.
 */
import type { UiHit } from '@shared/play'
import type { NodeSet } from '@shared/ui-doc/edit'
import { findNode, serializeUiDoc } from '@shared/ui-doc/format'
import type { OwnScreen } from '@shared/ui-doc/own'
import { onHistoryMove } from '@/store/scene'
import { makeScreenOwn } from '@/ui-docs/own-actions'
import { beginUiGesture, endUiGestureInto, updateUiGesture } from '@/ui-docs/store'
import { replaceFileStepAfter } from '@/world/file-undo'
import { nodeLabel } from '@/ui-docs/ui-edit'
import { pauseEditStore } from './store'
import { sameUi } from './ui-select'

/** Steps that made a screen one's own in the paused game: the built-in piece selected then, and the document's. */
const remembered = new Map<number, { builtIn: UiHit; owned: UiHit }>()
let listening: (() => void) | null = null

function listen(): void {
  if (listening) return
  listening = onHistoryMove((entry, direction) => {
    const step = remembered.get(entry.id)
    if (!step) return
    const now = pauseEditStore.getState()
    if (!now.ui) return
    if (direction === 'undo' && now.ui.doc === step.owned.doc) {
      // The file goes: the built-in piece is selected again (the game reports where it is now).
      pauseEditStore.setState({ ui: step.builtIn, uiRect: now.uiRect ?? step.builtIn.rect, uiOffer: null, uiTyping: false })
    } else if (direction === 'redo' && sameUi(now.ui, step.builtIn)) {
      pauseEditStore.setState({ ui: step.owned, uiRect: now.uiRect ?? step.owned.rect, uiOffer: null, uiTyping: false })
    }
  })
}

export interface MadeOwnInGame {
  path: string
  /** The document's piece for what was selected (null: none stands for it). */
  owned: UiHit | null
  /** The scene step that wrote the file (its `id`). */
  step: number | null
}

/**
 * Makes the screen `ui` is on the project's own and keeps `ui` selected as the document's piece.
 * Returns null when it could not be done (the person was told why).
 */
export async function makeOwnInGame(kind: OwnScreen, ui: UiHit): Promise<MadeOwnInGame | null> {
  const made = await makeScreenOwn(kind, { part: ui.part, param: ui.param })
  if (!made) return null
  const node = made.node ? findNode(made.doc, made.node) : null
  const now = pauseEditStore.getState()
  const box = (now.ui && sameUi(now.ui, ui) ? (now.uiDrag?.rect ?? now.uiRect) : null) ?? ui.rect
  const outer = ui.outer && node?.id !== 'card' && node?.id !== 'hud' ? { node: made.doc.nodes[0]?.id ?? 'card', label: ui.outer.label, rect: ui.outer.rect } : undefined
  const owned: UiHit | null = node ? { kind: 'node', doc: made.path, node: node.id, label: nodeLabel(node), rect: box, ...(ui.text ? { text: ui.text } : {}), ...(outer ? { outer } : {}) } : null
  if (owned && now.ui && sameUi(now.ui, ui)) pauseEditStore.setState({ ui: owned, uiRect: box, uiOffer: null })
  if (owned && made.step !== null) {
    remembered.set(made.step, { builtIn: ui, owned })
    listen()
  }
  return { path: made.path, owned, step: made.step }
}

/**
 * Makes the screen one's own and changes the same part of it at once (a typed size on a built-in
 * button): both in one undo step. `sets`: the change, given the part's node id in the new document.
 */
export async function ownAndChange(kind: OwnScreen, ui: UiHit, label: string, sets: (node: string) => NodeSet[]): Promise<MadeOwnInGame | null> {
  const made = await makeOwnInGame(kind, ui)
  const node = made?.owned?.node
  if (!made || !node) return made
  if (beginUiGesture(made.path, label)) {
    updateUiGesture(sets(node))
    const doc = endUiGestureInto()
    if (doc && made.step !== null) replaceFileStepAfter(made.step, serializeUiDoc(doc))
  }
  return made
}
