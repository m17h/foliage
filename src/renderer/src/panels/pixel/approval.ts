/**
 * Approving work in the Pixel Studio: the user marks frames or whole
 * animations as approved, and Claude can't change them (store/pixel.ts
 * refuses it, `@shared/pixel/protect`). The user still edits them by hand.
 * One undoable step each, like any edit.
 */
import { approvedFrames, setAnimationApproved, setFramesApproved } from '@shared/pixel/protect'
import { file as pixelFile } from '@/store/pixel'
import { userReplace } from './actions'
import { framesPhrase } from './timeline-model'

export function approveFrames(path: string, frames: readonly number[], approved: boolean): void {
  const doc = pixelFile(path)?.doc
  if (!doc || !frames.length) return
  const next = setFramesApproved(doc, frames, approved)
  if (next !== doc) userReplace(path, next, approved ? `Approve ${framesPhrase(frames)}` : `Remove approval of ${framesPhrase(frames)}`)
}

export function approveAnimation(path: string, name: string, approved: boolean): void {
  const doc = pixelFile(path)?.doc
  if (!doc) return
  const next = setAnimationApproved(doc, name, approved)
  if (next !== doc) userReplace(path, next, approved ? `Approve “${name}”` : `Remove approval of “${name}”`)
}

/** Removes the approval that protects a frame: its own, and the approved animation it is in. */
export function unapproveFrame(path: string, frame: number): void {
  const doc = pixelFile(path)?.doc
  if (!doc) return
  const next = setFramesApproved(doc, [frame], false)
  if (next !== doc) userReplace(path, next, `Remove approval of frame ${frame}`)
}

/** True when every one of `frames` is approved (on its own or in an approved animation). */
export function allApproved(doc: Parameters<typeof approvedFrames>[0], frames: readonly number[]): boolean {
  const approved = approvedFrames(doc)
  return frames.length > 0 && frames.every((f) => approved.has(f))
}
