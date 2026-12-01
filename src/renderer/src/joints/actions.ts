/**
 * Joints in the editor (shared/joint): adding one (with the physics it
 * needs), giving an object physics, and Add › Chain / Rope bridge. Each is
 * one undo step.
 */
import { BodyComponentSchema, ColliderComponentSchema, type Entity, type SceneDoc, type Vec3 } from '@shared/scene'
import { addEntity, generateEntityId, updateEntity, type EntityPatch } from '@shared/scene-ops'
import { defaultJoint, jointOf, type JointComponent, type JointKind } from '@shared/joint/format'
import { makeChain, type ChainStyle } from '@shared/joint/chain'
import { sceneStore } from '@/store/scene'
import { worldViewport } from '@/world/viewport-tools'
import { commitEntities, describeEntities } from '@/panels/inspector/edit'

/** What an object lacks to move on a joint: a body and a collider. */
export function missingPhysics(entity: Entity): ('body' | 'collider')[] {
  const c = entity.components
  return [...(c.body ? [] : (['body'] as const)), ...(c.collider ? [] : (['collider'] as const))]
}

/** The patch giving an object a dynamic body and a fitted collider where it has none. */
export function physicsPatch(entity: Entity): Record<string, unknown> {
  const c = entity.components
  return {
    ...(c.body ? {} : { body: BodyComponentSchema.parse({ kind: 'dynamic' }) }),
    ...(c.collider ? {} : { collider: ColliderComponentSchema.parse({ shape: 'auto' }) }),
  }
}

/** Add › Joint on the selected objects: a hinge to the world, with a body and collider where missing. */
export function addJoint(ids: readonly string[], kind: JointKind = 'hinge'): void {
  commitEntities(() => `Add joint to ${describeEntities(ids)}`, ids, (e) => (jointOf(e.components as Record<string, unknown>) ? null : { components: { ...physicsPatch(e), joint: defaultJoint(kind) } }))
}

/** "Add physics" for objects with a joint and no body. */
export function addPhysics(ids: readonly string[]): void {
  commitEntities(() => `Add physics to ${describeEntities(ids)}`, ids, (e) => {
    const patch = physicsPatch(e)
    return Object.keys(patch).length ? { components: patch } : null
  })
}

/** The patch replacing an object's joint (null removes it). Keeps fields this editor does not know. */
export function jointPatch(entity: Entity, change: Partial<Record<keyof JointComponent, unknown>> | null): EntityPatch | null {
  if (change === null) return jointOf(entity.components as Record<string, unknown>) ? { components: { joint: null } } : null
  const raw = (entity.components as Record<string, unknown>).joint
  const current = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const next: Record<string, unknown> = { ...current }
  let changed = false
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined) {
      if (key in next) {
        delete next[key]
        changed = true
      }
    } else if (JSON.stringify(next[key]) !== JSON.stringify(value)) {
      next[key] = value
      changed = true
    }
  }
  return changed ? { components: { joint: next } } : null
}

/** The scene with one object's joint fields changed (view drags). */
export function withJointChange(doc: SceneDoc, id: string, change: Partial<Record<keyof JointComponent, unknown>>): SceneDoc {
  const entity = doc.entities.find((e) => e.id === id)
  const patch = entity ? jointPatch(entity, change) : null
  return patch ? updateEntity(doc, id, patch) : doc
}

/** Add › Chain / Rope bridge: made where the view is looking, the group selected. */
export function addChain(style: ChainStyle, options: { at?: { x: number; y: number } } = {}): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const mode = store.doc.mode === '2d' ? '2d' : '3d'
  const place = worldViewport()?.placePoint(options.at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 }
  const p = place.position
  // A bridge spans to the right of the point at its height; a chain hangs from a point above it.
  const at: Vec3 = style === 'bridge' ? [p[0] - 4, p[1] + (mode === '3d' ? 0.6 : 0), mode === '2d' ? 0 : p[2]] : [p[0], p[1] + 4, mode === '2d' ? 0 : p[2]]
  const entities = makeChain({ style, mode, at, newId: generateEntityId })
  store.commit(style === 'bridge' ? 'Add rope bridge' : 'Add chain', (doc) => entities.reduce((d, e) => addEntity(d, e), doc))
  sceneStore.getState().select(entities[0]!.id, 'replace')
  return entities[0]!.id
}
