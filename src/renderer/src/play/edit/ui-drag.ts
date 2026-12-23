/**
 * Dragging the selected piece of the game's UI in the paused game: its body
 * (from the overlay's canvas) or its handles (ui-handles.tsx). The box drawn
 * follows the pointer at once (ahead of the game, where the result is known
 * exactly); the game follows through the stores (ScreenStyle params, a UI
 * document, `uiPlace`).
 *
 * - A part of a UI document inside a row, column, panel or grid is dragged
 *   among the others: a line shows where it lands (ui-docs/reorder.ts); out
 *   of its container the drag moves the whole piece instead.
 * - Other parts that follow a layout (a button on a built-in card) don't move
 *   on their own: dragging their body moves the whole piece they are on
 *   (which is then selected).
 * - Sizing a button or words of a built-in card makes the screen the
 *   project's own first (a UI document equal to the card) and sizes the same
 *   part of it, all in one undo step, with a short note saying so.
 */
import type { UiHit, UiRect } from '@shared/play'
import { findNode, serializeUiDoc } from '@shared/ui-doc/format'
import { OWN_FILES } from '@shared/ui-doc/own'
import { sceneStore } from '@/store/scene'
import { cancelUiGesture, endUiGestureInto, getUiDoc } from '@/ui-docs/store'
import { editTarget, nodeLabel, offerFor, startUiEdit, type UiEditDrag, type UiEditMode, type UiEditTarget } from '@/ui-docs/ui-edit'
import { reorderable, startReorder, type ReorderDrag } from '@/ui-docs/reorder'
import * as session from './session'
import { replaceFileStepAfter } from '@/world/file-undo'
import { makeOwnInGame } from './own-in-game'
import { noteSaved, pauseEditStore } from './store'
import { outerHit } from './ui-select'

export interface PausedUiDrag {
  move(pointer: { x: number; y: number }, free: boolean): void
  end(): void
  cancel(): void
}

/** The game view's size (CSS px). */
function viewSize(): { width: number; height: number } {
  const size = pauseEditStore.getState().view?.size
  if (size && size.width > 0 && size.height > 0) return size
  const el = document.querySelector<HTMLElement>('[data-pause-edit=canvas]')
  return { width: el?.clientWidth || 960, height: el?.clientHeight || 540 }
}

const stop = (rect: UiRect | null) => pauseEditStore.setState({ dragging: false, uiDrag: null, ...(rect ? { uiRect: rect } : {}) })

/** Wraps a started edit as the paused game's drag (the box drawn ahead, the guides). */
function asPausedDrag(drag: UiEditDrag): PausedUiDrag {
  let last: UiRect | null = null
  return {
    move(p, free) {
      const r = drag.update(p, free)
      last = r.exact ? r.rect : null
      pauseEditStore.setState({ uiDrag: { rect: r.exact ? r.rect : null, guides: r.guides } })
    },
    end() {
      drag.end()
      // The box stays where it was dropped until the game reports where it drew it.
      stop(last)
    },
    cancel() {
      drag.cancel()
      stop(null)
    },
  }
}

/** Starts a drag of the selected UI piece from `pointer` (view px); null when it can't (the offer shows instead). */
export function beginPausedUiDrag(mode: UiEditMode, pointer: { x: number; y: number }): PausedUiDrag | null {
  const { ui, uiRect } = pauseEditStore.getState()
  // One thing in a layer over the whole view (a bubble): the game puts it where it goes.
  if (!ui || !uiRect || ui.spot) return null
  const first = editTarget(ui)
  // A part in a row, column, panel or grid of a UI document: dragged among the others (out of its container: the whole piece moves).
  if (mode === 'move' && first.kind === 'node' && !first.top && reorderable(first.doc, first.node)) return reorderDrag(first, pointer)
  return beginMoveOrSize(mode, pointer)
}

/** The drag as it was before reordering: a part that follows a layout drags the whole piece it is on. */
function beginMoveOrSize(mode: UiEditMode, pointer: { x: number; y: number }): PausedUiDrag | null {
  const { ui, uiRect } = pauseEditStore.getState()
  if (!ui || !uiRect) return null
  let target = editTarget(ui)
  let rect = uiRect
  // A part that follows a layout: its body drags the whole piece it is on.
  if (mode === 'move' && (target.kind === 'inner' || (target.kind === 'node' && !target.top))) {
    const outer = outerHit(ui)
    if (outer) {
      pauseEditStore.setState({ ui: outer, uiRect: outer.rect, uiOffer: null })
      target = editTarget(outer)
      rect = outer.rect
    }
  }
  if (target.kind === 'inner' && target.own && mode !== 'move') return convertingDrag(ui, target.own, mode, rect, pointer)
  const drag = startUiEdit(target, mode, rect, viewSize(), pointer)
  if (!drag) {
    const offer = offerFor(target)
    if (offer) pauseEditStore.setState({ uiOffer: { ...offer, tried: mode === 'move' ? 'move' : 'size' } })
    return null
  }
  pauseEditStore.setState({ dragging: true, uiOffer: null, hover: null })
  return asPausedDrag(drag)
}

/**
 * Dragging a part of a UI document among the others in its container (ui-docs/reorder.ts): the game
 * says where they are drawn, then a line shows where it lands; let go and it goes there (one undo
 * step). Taken out of its container, the drag moves the whole piece instead (as before).
 */
function reorderDrag(target: Extract<UiEditTarget, { kind: 'node' }>, start: { x: number; y: number }): PausedUiDrag {
  const info = reorderable(target.doc, target.node)!
  const node = findNode(target.doc, target.node)
  const name = node ? nodeLabel(node) : target.node
  pauseEditStore.setState({ dragging: true, uiOffer: null, hover: null, uiDrag: { rect: null, guides: [] } })
  let reorder: ReorderDrag | null = null
  let outer: PausedUiDrag | null = null
  let latest: { p: { x: number; y: number }; free: boolean } | null = null
  let state: 'asking' | 'reordering' | 'ended' | 'cancelled' | 'done' = 'asking'
  const show = () => {
    if (!latest) return
    if (outer) return outer.move(latest.p, latest.free)
    if (!reorder) return
    const r = reorder.update(latest.p)
    if (r) {
      pauseEditStore.setState({ uiDrag: { rect: null, guides: [], reorder: r } })
      return
    }
    // Out of its container: the whole piece moves, from where the drag began (as before reordering existed).
    pauseEditStore.setState({ dragging: false, uiDrag: null })
    outer = beginMoveOrSize('move', start)
    if (outer) outer.move(latest.p, latest.free)
    else pauseEditStore.setState({ dragging: false, uiDrag: null })
  }
  void session.uiBoxes(target.path, [info.parent.id, ...info.ids]).then((boxes) => {
    if (state === 'cancelled' || state === 'done') return
    const doc = getUiDoc(target.path)
    reorder = boxes && doc ? startReorder(target.path, doc, target.node, boxes, start, name) : null
    if (!reorder) {
      // The game did not say where they are: the drag moves the whole piece, as before.
      outer = beginMoveOrSize('move', start)
    }
    if (state === 'ended') {
      show()
      finish()
      return
    }
    state = 'reordering'
    show()
  })
  const finish = () => {
    state = 'done'
    if (outer) return outer.end()
    reorder?.end()
    stop(null)
  }
  return {
    move(p, free) {
      latest = { p, free }
      if (state === 'reordering') show()
    },
    end() {
      if (state === 'asking') state = 'ended'
      else if (state === 'reordering') finish()
    },
    cancel() {
      const was = state
      state = 'cancelled'
      if (was === 'reordering' && outer) return outer.cancel()
      stop(null)
    },
  }
}

/**
 * The first size drag on a button (or words) of a built-in card: the screen becomes the project's own
 * at once (a UI document equal to it), then the drag sizes the same part of the document. The drag and
 * the conversion are one undo step (the scene step that wrote the file ends with the drag's result).
 */
function convertingDrag(ui: UiHit, own: NonNullable<Extract<ReturnType<typeof editTarget>, { kind: 'inner' }>['own']>, mode: UiEditMode, rect: UiRect, start: { x: number; y: number }): PausedUiDrag {
  pauseEditStore.setState({ dragging: true, uiOffer: null, hover: null })
  let latest: { p: { x: number; y: number }; free: boolean } | null = null
  let inner: UiEditDrag | null = null
  let step: number | null = null
  let path = ''
  let shown: UiRect | null = null
  // Nothing happens until the pointer moves (a click on the handle changes nothing).
  let state: 'idle' | 'converting' | 'dragging' | 'ended' | 'cancelled' | 'done' = 'idle'
  const apply = () => {
    if (!inner || !latest) return
    const r = inner.update(latest.p, latest.free)
    shown = r.exact ? r.rect : null
    pauseEditStore.setState({ uiDrag: { rect: r.exact ? r.rect : null, guides: r.guides } })
  }
  const finish = () => {
    state = 'done'
    const doc = inner ? endUiGestureInto() : null
    // One step: undo takes the size and the file back together.
    if (doc && step !== null) replaceFileStepAfter(step, serializeUiDoc(doc))
    stop(shown)
    const what = ui.choice !== undefined ? 'this button' : 'these words'
    noteSaved(`Made the ${OWN_FILES[own].label} your own so ${what} can change on ${ui.choice !== undefined ? 'its' : 'their'} own · ${path}`, { undo: true })
  }
  const undoConversion = () => {
    const scene = sceneStore.getState()
    if (step !== null && scene.past.at(-1)?.id === step) scene.undo()
  }
  const convert = () => void makeOwnInGame(own, ui).then((made) => {
    if (state === 'cancelled') {
      if (made) {
        step = made.step
        undoConversion()
      }
      return
    }
    const owned = made?.owned ?? null
    if (!made || !owned) {
      stop(null)
      state = 'done'
      return
    }
    step = made.step
    path = made.path
    inner = startUiEdit(editTarget(owned), mode, rect, viewSize(), start)
    if (state === 'ended') {
      apply()
      finish()
      return
    }
    state = 'dragging'
    apply()
  })
  return {
    move(p, free) {
      latest = { p, free }
      if (state === 'idle') {
        state = 'converting'
        convert()
      }
      if (state === 'dragging') apply()
      else if (state === 'converting') pauseEditStore.setState({ uiDrag: { rect: null, guides: [] } })
    },
    end() {
      if (state === 'idle') {
        state = 'done'
        stop(null)
      } else if (state === 'converting') state = 'ended'
      else if (state === 'dragging') finish()
    },
    cancel() {
      if (state === 'idle') {
        state = 'done'
        stop(null)
      } else if (state === 'converting') {
        state = 'cancelled'
        stop(null)
      } else if (state === 'dragging') {
        state = 'done'
        cancelUiGesture()
        stop(null)
        undoConversion()
      }
    },
  }
}
