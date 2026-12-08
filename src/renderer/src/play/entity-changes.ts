/**
 * The document-diff bridge of pause-and-change (BUILD-PLAN 4g, design §1.6):
 * every change to the open scene (the inspector, the paused game's handles,
 * the Objects panel, Claude, undo, a reload from disk) becomes live messages
 * for the running game, so one path keeps the game and the scene file alike.
 *
 * Behavior parameters, paths, joints and sequences keep their own messages
 * (controller.ts); everything else of an object goes here: its transform
 * channels, name, enabled, 2D layer and components, objects added and
 * removed. Pure, compared by reference first (documents are immutable).
 */
import { BEHAVIORS_KEY, type Entity, type SceneDoc, type Vec3 } from '@shared/scene'
import type { HostMessage } from '@shared/play'

export type SetTransform = Extract<HostMessage, { type: 'set-transform' }>
export type SetComponents = Extract<HostMessage, { type: 'set-components' }>
export type EntityMessage =
  | SetTransform
  | SetComponents
  | Extract<HostMessage, { type: 'add-entities' }>
  | Extract<HostMessage, { type: 'remove-entities' }>
  | Extract<HostMessage, { type: 'set-entities' }>

/** Components with messages of their own (controller.ts): never part of `set-components`. */
const OWN_MESSAGES = new Set(['path', 'joint', 'sequence'])
/** More changed objects than this in one change (a reload from disk) go as one `set-entities`. */
export const BATCH_OVER = 200

const sameVec = (a: readonly number[], b: readonly number[]) => a === b || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2])

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

const behaviorNames = (value: unknown): string =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).sort().join('|') : ''

/** The transform channels that differ (all of them, and the parent, when it was hung elsewhere). */
export function transformChange(before: Entity, after: Entity, final: boolean): SetTransform | null {
  const reparented = before.parent !== after.parent
  const a = before.transform
  const b = after.transform
  if (!reparented && a === b) return null
  const change: SetTransform = { type: 'set-transform', entityId: after.id, final }
  if (reparented) change.parent = after.parent
  if (reparented || !sameVec(a.position, b.position)) change.position = [...b.position] as Vec3
  if (reparented || !sameVec(a.rotation, b.rotation)) change.rotation = [...b.rotation] as Vec3
  if (reparented || !sameVec(a.scale, b.scale)) change.scale = [...b.scale] as Vec3
  return change.position || change.rotation || change.scale || change.parent !== undefined ? change : null
}

/** Name, enabled, layer and the components that differ (null: removed). Behaviors only when some were added or removed. */
export function componentChange(before: Entity, after: Entity): SetComponents | null {
  const change: SetComponents = { type: 'set-components', entityId: after.id, components: {} }
  if (before.name !== after.name) change.name = after.name
  if (before.enabled !== after.enabled) change.enabled = after.enabled
  if ((before.layer ?? null) !== (after.layer ?? null)) change.layer = after.layer ?? null
  if (before.components !== after.components) {
    const was = before.components as Record<string, unknown>
    const now = after.components as Record<string, unknown>
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (OWN_MESSAGES.has(key)) continue
      const x = was[key]
      const y = now[key]
      if (x === y) continue
      // Parameters of behaviors that stay go through `set-params`; added or removed behaviors show next time.
      if (key === BEHAVIORS_KEY) {
        if (behaviorNames(x) !== behaviorNames(y)) change.components[key] = y ?? null
        continue
      }
      if (!sameJson(x, y)) change.components[key] = y === undefined ? null : y
    }
  }
  return Object.keys(change.components).length || change.name !== undefined || change.enabled !== undefined || change.layer !== undefined ? change : null
}

/**
 * Live messages for the difference between two versions of the running scene. `final`: false while a
 * drag goes on (bodies wake and colliders settle when it ends). Objects added come parents first, in
 * the document's order; removed ones are listed once (the game removes what hangs from them).
 */
export function entityChanges(before: SceneDoc, after: SceneDoc, options: { final: boolean } = { final: true }): EntityMessage[] {
  if (before.entities === after.entities) return []
  const previous = new Map(before.entities.map((e) => [e.id, e]))
  const next = new Set<string>()
  const added: Entity[] = []
  const changed: Entity[] = []
  const transforms: SetTransform[] = []
  const components: SetComponents[] = []
  for (const entity of after.entities) {
    next.add(entity.id)
    const old = previous.get(entity.id)
    if (!old) {
      added.push(entity)
      continue
    }
    if (old === entity) continue
    const move = transformChange(old, entity, options.final)
    const parts = componentChange(old, entity)
    if (move) transforms.push(move)
    if (parts) components.push(parts)
    if (move || parts) changed.push(entity)
  }
  const removedAll = before.entities.filter((e) => !next.has(e.id))
  const removedIds = new Set(removedAll.map((e) => e.id))
  // Only the top of what went: the game takes what hangs from them along.
  const removed = removedAll.filter((e) => e.parent === null || !removedIds.has(e.parent)).map((e) => e.id)
  if (added.length + changed.length + removed.length > BATCH_OVER) {
    return [{ type: 'set-entities', entities: [...changed, ...added], ...(removed.length ? { removed } : {}) }]
  }
  const out: EntityMessage[] = []
  if (removed.length) out.push({ type: 'remove-entities', ids: removed })
  if (added.length) out.push({ type: 'add-entities', entities: added })
  out.push(...transforms, ...components)
  return out
}

/** Merges a later transform change of the same object into an earlier one (sent once per frame while dragging). */
export function mergeTransform(earlier: SetTransform, later: SetTransform): SetTransform {
  return {
    ...earlier,
    ...later,
    ...(later.parent === undefined && earlier.parent !== undefined ? { parent: earlier.parent } : {}),
    ...(later.position ? {} : earlier.position ? { position: earlier.position } : {}),
    ...(later.rotation ? {} : earlier.rotation ? { rotation: earlier.rotation } : {}),
    ...(later.scale ? {} : earlier.scale ? { scale: earlier.scale } : {}),
  }
}
