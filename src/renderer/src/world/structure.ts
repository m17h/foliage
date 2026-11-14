/**
 * The parts of a copy keep the original's structure: moving a part out of
 * its copy, under another part, or into another order cannot be kept as a
 * difference (a copy only stores changed settings), so those changes stop
 * with a short message that offers Unlink (the copy becomes ordinary
 * objects you can arrange freely) instead of snapping back on reload.
 * The Objects panel shows it as a message; the AI's tools get it as an error.
 */
import { copyOfEntity } from '@shared/objects/format'
import { ownersOf } from '@shared/objects/link'
import type { SceneDoc } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'

/** The outermost copy a part belongs to, or null for anything that is not a part. */
function copyOfPart(doc: SceneDoc, id: string): string | null {
  const owners = ownersOf(id, (prefix) => {
    const e = findEntity(doc, prefix)
    return !!e && !!copyOfEntity(e)
  })
  return owners[0] ?? null
}

/** The copies whose parts `ids` would rearrange. */
export function copiesRearranged(doc: SceneDoc, ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => copyOfPart(doc, id)).filter((c): c is string => !!c))]
}

/** For the AI's tools: why moving `id` cannot be kept, or null when it can. */
export function partMoveProblem(doc: SceneDoc, id: string): string | null {
  const copy = copyOfPart(doc, id)
  if (!copy) return null
  const root = findEntity(doc, copy)
  const link = root ? copyOfEntity(root) : null
  const part = findEntity(doc, id)
  return (
    `"${part?.name ?? id}" is a part of "${root?.name ?? copy}" (id ${copy}), a copy of the reusable object ${link?.file ?? '?'}. ` +
    `Parts keep the original's structure: a copy stores only changed settings, so moving or reordering a part would be lost when the scene is saved. ` +
    `Unlink the copy first (place_objects with arrange { ids: ["${copy}"], do: "unlink" }; it becomes ordinary objects and stops following the original), ` +
    `or change the original file so every copy follows.`
  )
}

/**
 * True (and tells the user why) when moving `ids` would rearrange the parts
 * of a copy. Call before moving, reordering or regrouping entities.
 */
export function blocksPartMove(ids: readonly string[]): boolean {
  const doc = sceneStore.getState().doc
  if (!doc) return false
  const copies = copiesRearranged(doc, ids)
  if (!copies.length) return false
  const name = copies.length === 1 ? (findEntity(doc, copies[0]!)?.name ?? 'this copy') : `${copies.length} copies`
  toast.info(`The parts of ${name} keep the original’s order`, {
    description: 'Unlink to arrange them freely (it stops following the original), or change the original itself (Edit original).',
    // Loaded when used: the Objects panel's commands import this file and stay free of file access.
    action: { label: 'Unlink', onClick: () => void import('./actions').then((m) => m.unlinkCopies(copies)) },
  })
  return true
}
