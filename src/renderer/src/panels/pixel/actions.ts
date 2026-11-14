/**
 * The Pixel Studio's own edits, all through the pixel store (the path the
 * AI uses too), committed with source "user"; change events carry the
 * source, so the canvas highlights only what the AI or the disk changed.
 * Errors from invalid operations become toasts in plain words.
 */
import { toast } from '@/components/ui'
import type { OpTarget, OpsResult, PixelOp } from '@shared/pixel/ops'
import type { PixelDoc } from '@shared/pixel/format'
import {
  applyPixel,
  beginPixelGesture,
  file as pixelFile,
  redoPixel,
  replacePixelDoc,
  setPixelCels,
  undoPixel,
  type PixelGesture,
} from '@/store/pixel'

/** Runs one of the studio's own edits (kept as a seam for tracing; the store marks every commit with its source). */
function asUser<T>(run: () => T): T {
  return run()
}

/** Turns "Operation 1 (outline): Layer l1 \"Body\" is locked. Unlock it first (updateLayer locked: false)." into words for people. */
export function friendlyError(err: unknown): string {
  let text = err instanceof Error ? err.message : String(err)
  text = text.replace(/^Operation \d+ \([^)]*\): /, '')
  text = text.replace(/Layer \w+ "([^"]+)" is locked\..*$/, 'The layer “$1” is locked. Unlock it to change it.')
  text = text.replace(/ \((updateLayer|addColor|setAnimation|pixel_\w+)[^)]*\)/g, '')
  return text
}

/** Runs document operations as one undo step. Returns null (after a toast) when they can't be applied. */
export function userApply(path: string, ops: readonly (PixelOp & OpTarget)[], label: string, target?: OpTarget): OpsResult | null {
  try {
    return asUser(() => applyPixel(path, ops, { label, target, source: 'user' }))
  } catch (err) {
    toast.error(`Couldn’t ${label.charAt(0).toLowerCase()}${label.slice(1)}`, { description: friendlyError(err) })
    return null
  }
}

export function userSetCels(path: string, updates: { layer: string; frame: number; data: Uint8Array | null }[], label: string): OpsResult | null {
  try {
    return asUser(() => setPixelCels(path, updates, label, 'user'))
  } catch (err) {
    toast.error(`Couldn’t ${label.toLowerCase()}`, { description: friendlyError(err) })
    return null
  }
}

export function userReplace(path: string, next: PixelDoc, label: string): boolean {
  try {
    asUser(() => replacePixelDoc(path, next, label, 'user'))
    return true
  } catch (err) {
    toast.error(`Couldn’t ${label.toLowerCase()}`, { description: friendlyError(err) })
    return false
  }
}

/** A continuous edit (stroke, shape, drag) that becomes one undo step when it ends. */
export interface UserGesture {
  setCels(updates: { layer: string; frame: number; data: Uint8Array | null }[]): void
  end(): void
  cancel(): void
}

export function userGesture(path: string, label: string): UserGesture | null {
  let g: PixelGesture
  try {
    g = asUser(() => beginPixelGesture(path, label, 'user'))
  } catch (err) {
    toast.error(`Couldn’t ${label.toLowerCase()}`, { description: friendlyError(err) })
    return null
  }
  return {
    setCels: (updates) => {
      try {
        asUser(() => g.setCels(updates))
      } catch {
        // The document changed under the stroke (layer removed, size changed): the next move or the end settles it.
      }
    },
    end: () => asUser(() => g.end()),
    cancel: () => asUser(() => g.cancel()),
  }
}

export function userUndo(path: string): void {
  asUser(() => undoPixel(path))
}

export function userRedo(path: string): void {
  asUser(() => redoPixel(path))
}

export { activeFrame, activeLayerId, setFrame } from './doc-view'

/** The last history entry, for "AI changed this" notes. */
export function lastHistoryEntry(path: string): { label: string; source: 'user' | 'ai' | 'file' } | null {
  const past = pixelFile(path)?.past
  const last = past?.[past.length - 1]
  return last ? { label: last.label, source: last.source } : null
}
