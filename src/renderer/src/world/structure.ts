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
import type { Entity, SceneDoc } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'

/** A brushed set: a top-level group the place brush paints into (world/viewport-tools.ts). */
export function isPaintedSet(e: Entity): boolean {
  return e.parent === null && (e.components as Record<string, unknown>).paintedGroup === true
}

/**
 * What a click on an object selects (the viewport and the paused game share it): a part of a
 * copy selects the whole copy, unless that copy (or one of its parts) is selected already; then
 * the part itself. Inside a brushed set the set comes first, then the item. `whole`: always the
 * copy (marquee). Pure.
 */
export function selectTargetFor(doc: SceneDoc, selection: readonly string[], id: string, whole = false): string {
  let root: string | null = null
  for (let at = id.indexOf('/'); at > 0; at = id.indexOf('/', at + 1)) {
    const prefix = id.slice(0, at)
    const e = findEntity(doc, prefix)
    if (e && copyOfEntity(e)) {
      root = prefix
      break
    }
  }
  // An item of a brushed set (or a part of one): the whole set first, then the item, then the part.
  const item = root ?? id
  const parentId = findEntity(doc, item)?.parent ?? null
  const parent = parentId ? findEntity(doc, parentId) : undefined
  const set = parent && isPaintedSet(parent) ? parent.id : null
  if (whole) return root ?? id
  const inSet = (s: string) => {
    for (let e = findEntity(doc, s.includes('/') ? s.slice(0, s.indexOf('/')) : s); e; e = e.parent ? findEntity(doc, e.parent) : undefined) if (e.id === set) return true
    return false
  }
  if (set && !selection.some(inSet)) return set
  if (!root) return id
  const inside = selection.some((s) => s === root || s.startsWith(`${root}/`))
  return inside ? id : root
}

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
