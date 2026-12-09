/**
 * Pure, immutable operations on scene documents. Every function returns a new
 * document (or the same reference when nothing changed) and never mutates its
 * input, so documents can be used directly as undo snapshots.
 */
import {
  CameraComponentSchema,
  ComponentsSchema,
  IDENTITY_TRANSFORM,
  LightComponentSchema,
  MeshComponentSchema,
  ModelComponentSchema,
  SpriteComponentSchema,
  type Components,
  type Entity,
  type LightKind,
  type MeshShape,
  type SceneDoc,
  type Transform,
} from './scene'
import { remapJointTarget } from './joint/format'
import { looksLikeSequence, SEQUENCE_KEY } from './sequence/format'
import { mergeSequencePatch } from './sequence/edit'

// --- ids & names ------------------------------------------------------------

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function generateEntityId(): string {
  let out = 'e_'
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length]
  return out
}

/** "Cube" -> "Cube", "Cube 2", "Cube 3"... unique among `taken`. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken)
  if (!names.has(base)) return base
  const match = /^(.*?)(?: (\d+))?$/.exec(base)
  const stem = match?.[1] || base
  let n = match?.[2] ? BigInt(match[2]) + 1n : 2n
  while (names.has(`${stem} ${n}`)) n++
  return `${stem} ${n}`
}

// --- queries ----------------------------------------------------------------

/**
 * Nothing to see or play yet: every entity is only a camera or a light, as in
 * a new project made from a bare template. False for an empty entity list
 * too (nothing at all, not even a camera, is a different situation).
 */
export function isEmptyWorld(doc: SceneDoc | null): boolean {
  if (!doc || doc.entities.length === 0) return false
  return doc.entities.every((entity) => {
    const keys = (Object.keys(entity.components) as (keyof Components)[]).filter((key) => entity.components[key] !== undefined)
    return keys.length > 0 && keys.every((key) => key === 'camera' || key === 'light')
  })
}

export function findEntity(doc: SceneDoc, id: string): Entity | undefined {
  return doc.entities.find((e) => e.id === id)
}

export function childrenOf(doc: SceneDoc, parent: string | null): Entity[] {
  return doc.entities.filter((e) => e.parent === parent)
}

/** Ids of all descendants of `id` (not including `id`), depth-first. */
export function descendantsOf(doc: SceneDoc, id: string): string[] {
  const byParent = new Map<string, string[]>()
  for (const e of doc.entities) {
    if (e.parent === null) continue
    const list = byParent.get(e.parent)
    if (list) list.push(e.id)
    else byParent.set(e.parent, [e.id])
  }
  const out: string[] = []
  const seen = new Set([id])
  const stack = [...(byParent.get(id) ?? [])].reverse()
  while (stack.length) {
    const child = stack.pop()!
    if (seen.has(child)) continue
    seen.add(child)
    out.push(child)
    const children = byParent.get(child) ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!)
  }
  return out
}

export function isDescendantOf(doc: SceneDoc, id: string, ancestor: string): boolean {
  let cursor = findEntity(doc, id)?.parent ?? null
  while (cursor !== null) {
    if (cursor === ancestor) return true
    cursor = findEntity(doc, cursor)?.parent ?? null
  }
  return false
}

/** Drops ids whose ancestor is also in the list. */
export function topLevelOnly(doc: SceneDoc, ids: readonly string[]): string[] {
  const set = new Set(ids)
  return [...set].filter((id) => {
    let cursor = findEntity(doc, id)?.parent ?? null
    while (cursor !== null) {
      if (set.has(cursor)) return false
      cursor = findEntity(doc, cursor)?.parent ?? null
    }
    return true
  })
}

// --- presets ----------------------------------------------------------------

export const ENTITY_PRESETS = [
  'empty',
  'box',
  'sphere',
  'plane',
  'cylinder',
  'cone',
  'capsule',
  'torus',
  'model',
  'sprite',
  'directional-light',
  'point-light',
  'spot-light',
  'camera',
] as const
export type EntityPreset = (typeof ENTITY_PRESETS)[number]

const PRESET_NAMES: Record<EntityPreset, string> = {
  empty: 'Empty',
  box: 'Cube',
  sphere: 'Sphere',
  plane: 'Plane',
  cylinder: 'Cylinder',
  cone: 'Cone',
  capsule: 'Capsule',
  torus: 'Torus',
  model: 'Model',
  sprite: 'Sprite',
  'directional-light': 'Directional Light',
  'point-light': 'Point Light',
  'spot-light': 'Spot Light',
  camera: 'Camera',
}

export function presetLabel(preset: EntityPreset): string {
  return PRESET_NAMES[preset]
}

function presetComponents(preset: EntityPreset): Components {
  switch (preset) {
    case 'empty':
      return {}
    case 'camera':
      return { camera: CameraComponentSchema.parse({}) }
    case 'sprite':
      return { sprite: SpriteComponentSchema.parse({}) }
    case 'model':
      return { model: ModelComponentSchema.parse({}) }
    case 'directional-light':
    case 'point-light':
    case 'spot-light': {
      const kind = preset.replace('-light', '') as LightKind
      return {
        light: LightComponentSchema.parse({
          kind,
          intensity: kind === 'directional' ? 1.5 : 8,
          castShadow: kind === 'directional',
        }),
      }
    }
    default:
      return { mesh: MeshComponentSchema.parse({ shape: preset satisfies MeshShape }) }
  }
}

function presetTransform(preset: EntityPreset): Transform {
  switch (preset) {
    case 'plane':
      return { ...IDENTITY_TRANSFORM, scale: [10, 1, 10] }
    case 'directional-light':
      return { ...IDENTITY_TRANSFORM, position: [4, 8, 4], rotation: [-50, 30, 0] }
    case 'point-light':
    case 'spot-light':
      return { ...IDENTITY_TRANSFORM, position: [0, 3, 0] }
    case 'camera':
      return { ...IDENTITY_TRANSFORM, position: [0, 2, 6], rotation: [-12, 0, 0] }
    default:
      return IDENTITY_TRANSFORM
  }
}

export function createEntity(preset: EntityPreset, overrides: Partial<Entity> = {}): Entity {
  return {
    id: generateEntityId(),
    name: PRESET_NAMES[preset],
    parent: null,
    enabled: true,
    transform: structuredClone(presetTransform(preset)),
    components: presetComponents(preset),
    ...overrides,
  }
}

// --- mutations --------------------------------------------------------------

function withEntities(doc: SceneDoc, entities: Entity[]): SceneDoc {
  return { ...doc, entities }
}

/**
 * Adds an entity. Its name is made unique among its siblings. When `index` is
 * given it is the position among the new siblings; otherwise it goes last.
 */
export function addEntity(doc: SceneDoc, entity: Entity, index?: number): SceneDoc {
  if (findEntity(doc, entity.id)) throw new Error(`Entity id "${entity.id}" already exists.`)
  if (entity.parent !== null && !findEntity(doc, entity.parent)) {
    throw new Error(`Parent "${entity.parent}" does not exist.`)
  }
  const siblings = childrenOf(doc, entity.parent)
  const named = { ...entity, name: uniqueName(entity.name, siblings.map((s) => s.name)) }
  const entities = doc.entities.slice()
  const before = index === undefined ? undefined : siblings[index]
  if (before) entities.splice(entities.indexOf(before), 0, named)
  else entities.push(named)
  return withEntities(doc, entities)
}

/** Removes entities and all of their descendants. */
export function removeEntities(doc: SceneDoc, ids: readonly string[]): SceneDoc {
  const doomed = new Set<string>()
  for (const id of ids) {
    if (!findEntity(doc, id)) continue
    doomed.add(id)
    for (const d of descendantsOf(doc, id)) doomed.add(d)
  }
  if (doomed.size === 0) return doc
  return withEntities(
    doc,
    doc.entities.filter((e) => !doomed.has(e.id)),
  )
}

export type EntityPatch = Partial<Pick<Entity, 'name' | 'enabled'>> & {
  transform?: Partial<Transform>
  /** Keys set to `null` are removed; other keys are replaced (merge first with `mergeComponentPatch`). */
  components?: Record<string, unknown | null>
}

export function updateEntity(doc: SceneDoc, id: string, patch: EntityPatch): SceneDoc {
  const index = doc.entities.findIndex((e) => e.id === id)
  const current = doc.entities[index]
  if (!current) return doc

  const next: Entity = { ...current }
  if (patch.name !== undefined) next.name = patch.name
  if (patch.enabled !== undefined) next.enabled = patch.enabled
  if (patch.transform) next.transform = { ...current.transform, ...patch.transform }
  if (patch.components) {
    const components: Record<string, unknown> = { ...current.components }
    for (const [key, value] of Object.entries(patch.components)) {
      if (value === null) delete components[key]
      else Object.defineProperty(components, key, { value, enumerable: true, writable: true, configurable: true })
    }
    next.components = components as Components
  }

  const sameTransform = (['position', 'rotation', 'scale'] as const).every((key) =>
    next.transform[key].every((value, i) => value === current.transform[key][i]),
  )
  const keys = Object.keys(next.components)
  if (next.name === current.name && next.enabled === current.enabled && sameTransform &&
    keys.length === Object.keys(current.components).length &&
    keys.every((key) => Object.hasOwn(current.components, key) && next.components[key] === current.components[key])) return doc

  const entities = doc.entities.slice()
  entities[index] = next
  return withEntities(doc, entities)
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Own data property even for keys like "__proto__". */
function setKey(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

/**
 * Which fields of a value are settings objects of their own (a sprite's `sway`, `shadow`, `glow`...):
 * field -> its own settings fields. Read from the scene schemas, so new settings merge without a list.
 * Arrays, records (name -> value), unions and plain values are not in it: they are replaced whole.
 */
type MergeTree = ReadonlyMap<string, MergeTree>
const NO_TREE: MergeTree = new Map()

interface SchemaLike {
  _zod?: { def?: { type?: string; innerType?: SchemaLike; in?: SchemaLike; shape?: Record<string, SchemaLike> } }
}

/** The object schema under optional/default/nullable/pipe wrappers, or null when it is no plain object. */
function objectShape(schema: SchemaLike | undefined): Record<string, SchemaLike> | null {
  let s = schema
  for (let i = 0; s && i < 8; i++) {
    const def = s._zod?.def
    if (!def) return null
    if (def.type === 'object') return def.shape ?? null
    if (def.type === 'optional' || def.type === 'default' || def.type === 'nullable' || def.type === 'catch' || def.type === 'prefault' || def.type === 'readonly') s = def.innerType
    else if (def.type === 'pipe') s = def.in
    else return null
  }
  return null
}

function mergeTreeOf(shape: Record<string, SchemaLike>, depth = 0): MergeTree {
  const tree = new Map<string, MergeTree>()
  if (depth > 4) return tree
  for (const [key, field] of Object.entries(shape)) {
    const inner = objectShape(field)
    if (inner) tree.set(key, mergeTreeOf(inner, depth + 1))
  }
  return tree
}

const componentTrees = new Map<string, MergeTree>()
/** Settings objects inside a built-in component (none for custom components, behaviors and sequences). */
function componentTree(key: string): MergeTree {
  let tree = componentTrees.get(key)
  if (!tree) {
    const shape = Object.hasOwn(ComponentsSchema.shape, key) ? objectShape((ComponentsSchema.shape as Record<string, SchemaLike>)[key]) : null
    tree = shape ? mergeTreeOf(shape) : NO_TREE
    componentTrees.set(key, tree)
  }
  return tree
}

/**
 * `base` with `patch` laid over it; a null in `patch` removes that key. Fields that are settings
 * objects (`tree`) merge the same way, so `{ sway: { amount: 1 } }` keeps the sway's other settings.
 */
function mergeFields(base: Record<string, unknown>, patch: Record<string, unknown>, tree: MergeTree = NO_TREE): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(base)) setKey(out, key, value)
  for (const [key, value] of Object.entries(patch)) {
    const sub = tree.get(key)
    if (value === null) delete out[key]
    else if (sub && isPlainObject(value)) {
      const before = Object.hasOwn(base, key) ? base[key] : undefined
      setKey(out, key, mergeFields(isPlainObject(before) ? before : {}, value, sub))
    } else setKey(out, key, value)
  }
  return out
}

/**
 * Turns a merge-style component patch (what the AI sends) into the
 * whole-component patch `updateEntity` takes, so a small change never wipes
 * what it did not mention: `behaviors` merge per behavior name and then per
 * parameter, other components merge field by field over the current value,
 * and so do their settings objects (a sprite's `sway`, `shadow`, `glow`...).
 * A null removes a component, a behavior, a parameter, a field or a setting.
 * Values that are not objects (arrays, numbers...) replace what was there.
 */
export function mergeComponentPatch(current: Components, patch: Record<string, unknown>): Record<string, unknown | null> {
  const out: Record<string, unknown | null> = {}
  const components = current as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    const before = Object.hasOwn(components, key) ? components[key] : undefined
    if (value === null || !isPlainObject(value)) {
      setKey(out, key, value)
      continue
    }
    const base = isPlainObject(before) ? before : {}
    // Sequences merge per track; keys the user timed by hand are kept (shared/sequence/edit.ts).
    if (key === SEQUENCE_KEY && (looksLikeSequence(before) || looksLikeSequence(value))) {
      setKey(out, key, mergeSequencePatch(before, value))
      continue
    }
    if (key !== 'behaviors') {
      setKey(out, key, mergeFields(base, value, componentTree(key)))
      continue
    }
    const behaviors = mergeFields(base, {})
    for (const [name, params] of Object.entries(value)) {
      if (params === null) delete behaviors[name]
      else if (isPlainObject(params)) setKey(behaviors, name, mergeFields(isPlainObject(behaviors[name]) ? behaviors[name] : {}, params))
      else setKey(behaviors, name, params)
    }
    setKey(out, key, behaviors)
  }
  return out
}

/** Shallow-merges fields into one component, creating it if missing. */
export function patchComponent(
  doc: SceneDoc,
  id: string,
  key: string,
  fields: Record<string, unknown>,
): SceneDoc {
  const entity = findEntity(doc, id)
  if (!entity) return doc
  const current = (entity.components as Record<string, unknown>)[key]
  const base = current && typeof current === 'object' ? (current as Record<string, unknown>) : {}
  return updateEntity(doc, id, { components: { [key]: { ...base, ...fields } } })
}

/**
 * Moves an entity under `newParent` (null = root). `beforeId`, when given,
 * must be a child of `newParent`; the entity is placed just before it,
 * otherwise it becomes the last child. Returns the same document if the move
 * is invalid (unknown ids, or it would create a cycle).
 */
export function reparentEntity(
  doc: SceneDoc,
  id: string,
  newParent: string | null,
  beforeId?: string | null,
): SceneDoc {
  const entity = findEntity(doc, id)
  if (!entity) return doc
  if (newParent !== null) {
    if (newParent === id || !findEntity(doc, newParent)) return doc
    if (isDescendantOf(doc, newParent, id)) return doc
  }
  if (beforeId === id) return doc
  if (beforeId != null && !doc.entities.some((e) => e.id === beforeId && e.parent === newParent)) return doc

  const moved: Entity = { ...entity, parent: newParent }
  const entities = doc.entities.filter((e) => e.id !== id)
  const beforeIndex = beforeId
    ? entities.findIndex((e) => e.id === beforeId && e.parent === newParent)
    : -1
  if (beforeIndex >= 0) entities.splice(beforeIndex, 0, moved)
  else entities.push(moved)
  if (entity.parent === newParent && entities.every((e, i) => e.id === doc.entities[i]?.id)) return doc
  return withEntities(doc, entities)
}

/**
 * Duplicates entities with their subtrees. Each copy is inserted right after
 * its original. Returns the new document and the ids of the top-level copies.
 */
export function duplicateEntities(
  doc: SceneDoc,
  ids: readonly string[],
): { doc: SceneDoc; newIds: string[] } {
  const roots = topLevelOnly(
    doc,
    [...new Set(ids)].filter((id) => findEntity(doc, id)),
  )
  if (!roots.length) return { doc, newIds: [] }
  let entities = doc.entities.slice()
  const newIds: string[] = []

  for (const rootId of roots) {
    const subtreeIds = [rootId, ...descendantsOf(doc, rootId)]
    const idMap = new Map<string, string>()
    // Parts of linked copies ("<copy id>/<part>") keep their path under the new copy's id.
    for (const old of [...subtreeIds].sort((a, b) => a.length - b.length)) {
      let mapped: string | null = null
      for (let at = old.lastIndexOf('/'); at > 0 && mapped === null; at = old.lastIndexOf('/', at - 1)) {
        const prefix = idMap.get(old.slice(0, at))
        if (prefix) mapped = prefix + old.slice(at)
      }
      idMap.set(old, mapped ?? generateEntityId())
    }
    const root = findEntity(doc, rootId)!
    const siblingNames = entities.filter((e) => e.parent === root.parent).map((e) => e.name)

    const copies = subtreeIds.map((oldId) => {
      const source = findEntity(doc, oldId)!
      const copy: Entity = structuredClone(source)
      copy.id = idMap.get(oldId)!
      if (oldId === rootId) copy.name = uniqueName(source.name, siblingNames)
      else copy.parent = idMap.get(source.parent!) ?? source.parent
      // A joint to another duplicated object holds that object's copy (a duplicated chain is a chain of its own).
      remapJointTarget(copy.components as Record<string, unknown>, idMap)
      return copy
    })

    // Flat arrays need not be depth-first; preserve the root's sibling order.
    const insertAt = entities.findIndex((e) => e.id === rootId) + 1
    entities = [...entities.slice(0, insertAt), ...copies, ...entities.slice(insertAt)]
    newIds.push(idMap.get(rootId)!)
  }

  return { doc: withEntities(doc, entities), newIds }
}
