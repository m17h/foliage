/**
 * "Draw this part": opens a part's image in the Pixel Studio (which opens or
 * creates a pixel document that saves back to that same image) and returns
 * to the character afterwards. The rig store reloads part images when the
 * file changes on disk, so the stage shows the new drawing at once.
 */
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { sourcePath, type RigPart } from '@shared/rig/format'
import { projectPathOf } from '../model/paths'

export type DrawTarget = { ok: true; path: string; image: string } | { ok: false; reason: string }

/** What drawing a part (or one of its looks) opens, or why it cannot. */
export function drawTarget(rigPath: string, part: Pick<RigPart, 'image' | 'name'>, variant: string | null, variants: RigPart['variants'], _exists?: (path: string) => boolean): DrawTarget {
  const source = variant ? (variants[variant] ?? part.image) : part.image
  if (!source) return { ok: false, reason: `${part.name} has no image yet: give it one first (Replace…).` }
  if (typeof source === 'object' && ('sheet' in source || source.rect)) return { ok: false, reason: `${part.name} shows a piece of a larger image or sheet; open that file to draw it.` }
  const image = projectPathOf(rigPath, sourcePath(source))
  if (!image) return { ok: false, reason: 'The image path leaves the project.' }
  return { ok: true, path: image, image }
}

/** Opens the part image in the Pixel Studio with a way back to this character ("Back to <label>"). */
export function openDrawTarget(target: Extract<DrawTarget, { ok: true }>, rigPath: string, label: string): void {
  openPixelStudio(target.path, { returnTo: { screen: 'character', focus: rigPath, label } })
}
