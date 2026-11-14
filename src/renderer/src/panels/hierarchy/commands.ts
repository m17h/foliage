/**
 * Hierarchy edit commands. Each is a single undo step through the scene store.
 */
import { addEntity, createEntity, reparentEntity, updateEntity } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { toast } from '@/components/ui'
import { getTreeIndex, isWithin, topLevelInOrder } from './tree-model'
import { blocksPartMove } from '@/world/structure'

function describe(ids: readonly string[]): string {
  const doc = sceneStore.getState().doc
  if (ids.length === 1 && doc) {
    const entity = getTreeIndex(doc.entities).byId.get(ids[0]!)
    if (entity) return entity.name
  }
  return `${ids.length} entities`
}

/**
 * Moves entities under `parent` (null = root), before `beforeId` (null = last),
 * keeping their relative order. Invalid targets (a moved entity or its
 * descendant) are ignored. One undo step.
 */
export function moveEntities(ids: readonly string[], parent: string | null, beforeId: string | null): boolean {
  const state = sceneStore.getState()
  if (!state.doc) return false
  const index = getTreeIndex(state.doc.entities)
  const moving = topLevelInOrder(index, ids)
  if (!moving.length) return false
  // Parts of a copy of a reusable object keep the original's structure (world/structure.ts).
  if (blocksPartMove(moving)) return false
  const movingSet = new Set(moving)
  if (parent !== null && isWithin(index, parent, movingSet)) return false
  if (beforeId !== null && movingSet.has(beforeId)) return false
  const before = state.doc
  state.commit(`Move ${describe(moving)}`, (doc) =>
    moving.reduce((d, id) => reparentEntity(d, id, parent, beforeId), doc),
  )
  return sceneStore.getState().doc !== before
}

export function setEnabled(ids: readonly string[], enabled: boolean) {
  if (!ids.length) return
  sceneStore
    .getState()
    .commit(`${enabled ? 'Enable' : 'Disable'} ${describe(ids)}`, (doc) =>
      ids.reduce((d, id) => updateEntity(d, id, { enabled }), doc),
    )
}

/** Wraps the selected top-level entities in a new empty parent placed where the first one was. */
export function createEmptyParent(ids: readonly string[]): string | null {
  const state = sceneStore.getState()
  if (!state.doc) return null
  const index = getTreeIndex(state.doc.entities)
  const targets = topLevelInOrder(index, ids)
  const first = targets[0] ? index.byId.get(targets[0]) : undefined
  if (!first || blocksPartMove(targets)) return null
  const parentId = first.parent !== null && index.byId.has(first.parent) ? first.parent : null
  const siblings = index.children.get(parentId) ?? []
  const group = createEntity('empty', { parent: parentId, name: 'Group' })
  state.commit(targets.length === 1 ? `Create parent for ${first.name}` : 'Create empty parent', (doc) => {
    let next = addEntity(doc, group, siblings.indexOf(first))
    for (const id of targets) next = reparentEntity(next, id, group.id, null)
    return next
  })
  sceneStore.getState().select(group.id)
  return group.id
}

export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`Copied ${what}`, { duration: 1600 })
  } catch {
    toast.error(`Could not copy ${what}`)
  }
}
