/**
 * What the user locked in a scene, and whether a change would touch it.
 *
 * The user locks an object (the lock in the Objects panel or the object's
 * menu: `components.locked`) or a 2D layer (the Layers panel). Locked things
 * cannot be picked in the viewport, and the AI must not change them: an
 * object is protected when it is locked itself, sits inside a locked object,
 * or is drawn on a locked layer. A locked layer cannot be removed or
 * unlocked by the AI; its other settings may change.
 *
 * Layers the engine locks itself (the generated side-view backdrops, locked
 * so a click doesn't pick the sky) are not the user's: they stay unpickable
 * in the viewport but do not protect anything from the AI (`layerLockedBy`).
 *
 * `lockProblems` compares a scene before and after a change and lists what
 * the change would do to protected things (empty: the change is allowed).
 * Reading locked things is always allowed.
 */
import type { Entity, SceneDoc } from './scene'
import { entityLayers, isLayered, sceneLayers } from './layers2d/ops'

type Doc = Pick<SceneDoc, 'mode' | 'entities' | 'layers'>

export interface Protection {
  /** `object`: locked itself; `inside`: inside a locked object; `layer`: drawn on a locked layer. */
  kind: 'object' | 'inside' | 'layer'
  /** Name of the locked object or layer. */
  by: string
}

function ownLock(entity: Entity): boolean {
  return (entity.components as Record<string, unknown> | undefined)?.locked === true
}

/**
 * The side-view backdrop layers the engine makes (tilemap_create), by id: their names. Projects
 * saved before layers said who locked them are told apart by these (a user's own lock says `user`).
 */
export const ENGINE_BACKDROP_LAYERS: Readonly<Record<string, string>> = { sky: 'Sky', clouds: 'Clouds', far: 'Far away', middle: 'Middle distance', near: 'Near background' }

/** Who locked a layer: the engine (not pickable, not protected), the user (protected), or null (unlocked). */
export function layerLockedBy(layer: { id: string; name: string; locked: boolean; lockedBy?: 'engine' | 'user' }): 'engine' | 'user' | null {
  if (!layer.locked) return null
  if (layer.lockedBy) return layer.lockedBy
  return ENGINE_BACKDROP_LAYERS[layer.id] === layer.name ? 'engine' : 'user'
}

/** Layers the user locked: id -> name. */
function lockedLayerMap(doc: Doc): Map<string, string> {
  if (!isLayered(doc)) return new Map()
  return new Map(sceneLayers(doc).filter((l) => layerLockedBy(l) === 'user').map((l) => [l.id, l.name]))
}

/** Every protected object of a scene, by id. */
export function lockedEntities(doc: Doc): Map<string, Protection> {
  const out = new Map<string, Protection>()
  const layers = lockedLayerMap(doc)
  if (!layers.size && !doc.entities.some(ownLock)) return out
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const layerOf = layers.size ? entityLayers(doc) : null
  for (const entity of doc.entities) {
    let protection: Protection | null = null
    let current: Entity | undefined = entity
    for (let depth = 0; current && depth < 256; depth++) {
      if (ownLock(current)) {
        protection = current === entity ? { kind: 'object', by: entity.name } : { kind: 'inside', by: current.name }
        break
      }
      current = current.parent ? byId.get(current.parent) : undefined
    }
    if (!protection && layerOf) {
      const name = layers.get(layerOf.get(entity.id) ?? '')
      if (name !== undefined) protection = { kind: 'layer', by: name }
    }
    if (protection) out.set(entity.id, protection)
  }
  return out
}

/** True when the scene holds anything the user locked (an object or a 2D layer). */
export function hasLocks(doc: Doc): boolean {
  return doc.entities.some(ownLock) || lockedLayerMap(doc).size > 0
}

/** Why one object is protected, or null when it is not. */
export function entityProtection(doc: Doc, id: string): Protection | null {
  return lockedEntities(doc).get(id) ?? null
}

/** `"Tree" (locked by the user)`, `"Leaf", which is inside "Tree" (locked by the user)`... */
export function describeProtected(name: string, protection: Protection): string {
  if (protection.kind === 'object') return `"${name}" (locked by the user)`
  if (protection.kind === 'inside') return `"${name}", which is inside "${protection.by}" (locked by the user)`
  return `"${name}", which is on the layer "${protection.by}" (locked by the user)`
}

function same(a: Entity, b: Entity): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** What a change from `before` to `after` would do to locked things (empty: nothing). */
export function lockProblems(before: Doc, after: Doc): string[] {
  const locked = lockedEntities(before)
  const lockedLayers = lockedLayerMap(before)
  if (!locked.size && !lockedLayers.size) return []
  const problems: string[] = []
  const beforeById = new Map(before.entities.map((e) => [e.id, e]))
  const afterById = new Map(after.entities.map((e) => [e.id, e]))
  for (const [id, protection] of locked) {
    const was = beforeById.get(id)!
    const now = afterById.get(id)
    if (!now) problems.push(`delete ${describeProtected(was.name, protection)}`)
    else if (!same(was, now)) problems.push(`change ${describeProtected(was.name, protection)}`)
  }
  // New or moved objects must not go inside a locked object or onto a locked layer.
  let afterLayers: Map<string, string> | null = null
  for (const entity of after.entities) {
    if (locked.has(entity.id)) continue
    const was = beforeById.get(entity.id)
    if (was && (was === entity || (was.parent === entity.parent && was.layer === entity.layer))) continue
    let parent = entity.parent ? afterById.get(entity.parent) : undefined
    let into: string | null = null
    for (let depth = 0; parent && depth < 256; depth++) {
      const protection = locked.get(parent.id)
      if (protection) {
        into = protection.kind === 'object' ? `"${parent.name}" (locked by the user)`
          : protection.kind === 'inside' ? `"${protection.by}" (locked by the user)`
            : `"${parent.name}", which is on the layer "${protection.by}" (locked by the user)`
        break
      }
      parent = parent.parent ? afterById.get(parent.parent) : undefined
    }
    if (into !== null) {
      problems.push(`put "${entity.name}" inside ${into}`)
      continue
    }
    if (lockedLayers.size && isLayered(after)) {
      afterLayers ??= entityLayers(after)
      const name = lockedLayers.get(afterLayers.get(entity.id) ?? '')
      if (name !== undefined) problems.push(`put "${entity.name}" on the layer "${name}" (locked by the user)`)
    }
  }
  if (lockedLayers.size) {
    const afterLayerList = isLayered(after) ? sceneLayers(after) : []
    for (const [id, name] of lockedLayers) {
      const now = afterLayerList.find((l) => l.id === id)
      if (!now) problems.push(`remove the layer "${name}" (locked by the user)`)
      else if (!now.locked) problems.push(`unlock the layer "${name}" (locked by the user)`)
    }
  }
  return problems
}

/** The message an AI gets when a change is refused because of locks. */
export function lockRefusal(problems: readonly string[]): string {
  const shown = problems.slice(0, 6).join('; ')
  const more = problems.length > 6 ? `; and ${problems.length - 6} more` : ''
  return `Not done: this would ${shown}${more}. The user locked these, so nothing was changed. Ask the user to unlock them, or leave them alone and work around them.`
}
