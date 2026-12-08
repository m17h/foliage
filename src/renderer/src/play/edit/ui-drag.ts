/**
 * Dragging the selected piece of the game's UI in the paused game: its body
 * (from the overlay's canvas) or its handles (ui-handles.tsx). The box drawn
 * follows the pointer at once (ahead of the game, where the result is known
 * exactly); the game follows through the stores (ScreenStyle params, a UI
 * document, `uiPlace`). A piece that can't move or size on its own shows why,
 * with the offer to make its screen one's own.
 */
import type { UiRect } from '@shared/play'
import { editTarget, offerFor, startUiEdit, type UiEditMode } from '@/ui-docs/ui-edit'
import { pauseEditStore } from './store'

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

/** Starts a drag of the selected UI piece from `pointer` (view px); null when it can't (the offer shows instead). */
export function beginPausedUiDrag(mode: UiEditMode, pointer: { x: number; y: number }): PausedUiDrag | null {
  const { ui, uiRect } = pauseEditStore.getState()
  if (!ui || !uiRect) return null
  const target = editTarget(ui)
  const drag = startUiEdit(target, mode, uiRect, viewSize(), pointer)
  if (!drag) {
    const offer = offerFor(target)
    if (offer) pauseEditStore.setState({ uiOffer: { ...offer, tried: mode === 'move' ? 'move' : 'size' } })
    return null
  }
  pauseEditStore.setState({ dragging: true, uiOffer: null, hover: null })
  const stop = (rect: UiRect | null) => pauseEditStore.setState({ dragging: false, uiDrag: null, ...(rect ? { uiRect: rect } : {}) })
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
