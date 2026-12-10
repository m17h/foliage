/**
 * World-building commands: reusable objects (save, place, unlink, use or
 * apply a copy's own settings, edit the original, select copies, replace),
 * grouping and the small arranging helpers that need no viewport. Each is
 * one undo step; the viewport-side helpers (standing things on surfaces)
 * live in viewport-tools.ts and are reached through `worldViewport()`.
 */
import { ModelComponentSchema, MeshComponentSchema, ColliderComponentSchema, type Entity, type SceneDoc, type Vec3 } from '@shared/scene'
import { addEntity, descendantsOf, findEntity, generateEntityId, removeEntities, topLevelOnly, updateEntity, uniqueName, type EntityPreset } from '@shared/scene-ops'
import { COPY_KEY, OBJECTS_DIR, copyOfEntity, generateObjectId, isObjectPath, objectNameFromPath, objectRoot, parseObject, serializeObject, slugify, type ObjectDoc } from '@shared/objects/format'
import { changeKey, ownersOf, partId, readSetting, splitChangeKey, writeSetting, type Template } from '@shared/objects/link'
import { isKitPath, kitDoc, kitProjectPath } from '@shared/objects/kit'
import { kitLightsIn2dUnits } from '@shared/kit2d/placed'
import { isKit2dPath } from '@shared/kit2d/catalog'
import { isModelPath } from '@shared/scene'
import { modelNameFromPath } from '@runtime/render/models'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { commitWithFile } from './file-undo'
import { adoptObject, ensureObjects, linkContext, objectLibrary } from './library'
import { localFromWorld, worldMatrix } from './transforms'
import { focusStore } from './focus'
import { worldViewport } from './viewport-tools'
import { blocksPartMove } from './structure'

const scene = () => sceneStore.getState()

// --- queries ----------------------------------------------------------------------------------

function byIdOf(doc: SceneDoc): Map<string, Entity> {
  return new Map(doc.entities.map((e) => [e.id, e]))
}

/** For an entity of the open scene: the copy it belongs to (outermost), the nearest copy, and its part path there. */
export interface CopyInfo {
  /** Top-level copy that holds the entity (the entity itself when it is one). */
  rootId: string
  /** Part path inside that copy ("" for its root). */
  path: string
  /** The nearest copy root (a copy nested inside another is its own nearest). */
  nearestId: string
  /** Path of the original's file. */
  file: string
  name: string
  template: Template | null
}

export function copyInfo(doc: SceneDoc | null, id: string): CopyInfo | null {
  if (!doc) return null
  const byId = byIdOf(doc)
  const isCopy = (x: string) => !!byId.get(x) && !!copyOfEntity(byId.get(x)!)
  const owners = ownersOf(id, isCopy)
  const self = byId.get(id)
  if (!self) return null
  const rootId = owners[0] ?? (copyOfEntity(self) ? id : null)
  if (!rootId) return null
  const nearestId = copyOfEntity(self) ? id : owners[owners.length - 1]!
  const root = byId.get(rootId)!
  const link = copyOfEntity(root)!
  const template = linkContext().template(link)
  const resolved = 'error' in template ? null : template
  return { rootId, path: rootId === id ? '' : id.slice(rootId.length + 1), nearestId, file: resolved?.file ?? link.file, name: resolved?.name ?? objectNameFromPath(link.file), template: resolved }
}

/** Every setting where a copy differs from its original, keyed like `copyOf.changes`. */
export function copyChanges(doc: SceneDoc | null, rootId: string): { changes: Record<string, unknown>; removed: string[] } | null {
  if (!doc) return null
  const result = linkContext().changesOf(doc.entities, rootId)
  return result ? { changes: result.changes, removed: result.removed } : null
}

/** Top-level copies in the open scene, by the file of their original. */
export function copiesOf(doc: SceneDoc, file: string): string[] {
  const byId = byIdOf(doc)
  const isCopy = (x: string) => !!byId.get(x) && !!copyOfEntity(byId.get(x)!)
  const out: string[] = []
  for (const e of doc.entities) {
    const link = copyOfEntity(e)
    if (!link || ownersOf(e.id, isCopy).length) continue
    const template = linkContext().template(link)
    if (('error' in template ? link.file : template.file) === file) out.push(e.id)
  }
  return out
}

// --- files ------------------------------------------------------------------------------------

function existingPaths(): Set<string> {
  const out = new Set<string>(Object.keys(objectLibrary.getState().docs))
  const walk = (nodes: readonly { path: string; children?: unknown[] }[]) => {
    for (const n of nodes) {
      out.add(n.path)
      if (Array.isArray(n.children)) walk(n.children as { path: string }[])
    }
  }
  walk(projectStore.getState().files)
  return out
}

/** A free file name in assets/objects for a name: "crate.object.json", "crate-2.object.json"... */
export function freeObjectPath(name: string, folder = OBJECTS_DIR): string {
  const taken = new Set([...existingPaths()].map((p) => p.toLowerCase()))
  const slug = slugify(name, 'object')
  for (let n = 1; ; n++) {
    const path = `${folder}/${n === 1 ? slug : `${slug}-${n}`}.object.json`
    if (!taken.has(path.toLowerCase())) return path
  }
}

async function writeText(path: string, text: string): Promise<boolean> {
  const result = await bridge.invoke('project:writeFile', path, text)
  if (!result.ok) {
    toast.error(`Could not save ${path}`, { description: result.error })
    return false
  }
  return true
}

/** A project path for an object: kit objects are copied into the project once (found again by their id). */
export async function materializeObject(path: string): Promise<string | null> {
  if (!isKitPath(path)) return path
  const doc = kitDoc(path)
  if (!doc && isKit2dPath(path)) throw new Error(`"${path}" is not in the 2D kit. Use "2D kit/<id>" or "2D kit/<look>/<view>/<id>.object.json" with an id from engine_reference("kit2d").`)
  if (!doc) return null
  const existing = Object.entries(objectLibrary.getState().docs).find(([, d]) => d.id === doc.id)
  if (existing) return existing[0]
  const target = kitProjectPath(path)
  const text = serializeObject(doc)
  if (!(await writeText(target, text))) return null
  adoptObject(target, doc)
  return target
}

// --- save as reusable -------------------------------------------------------------------------

/** Readable ids for the entities of a new object file ("crate", "lid", "lid-2"), keyed by old id. */
function readableIds(entities: readonly Entity[]): Map<string, string> {
  const map = new Map<string, string>()
  const taken = new Set<string>()
  for (const e of entities) {
    let id = slugify(e.name, 'part')
    for (let n = 2; taken.has(id); n++) id = `${slugify(e.name, 'part')}-${n}`
    taken.add(id)
    map.set(e.id, id)
  }
  return map
}

/** Remaps a parent id through the new ids, keeping part paths of copies ("<copy>/lid"). */
function mapParent(parent: string | null, ids: Map<string, string>): string | null {
  if (parent === null) return null
  const direct = ids.get(parent)
  if (direct) return direct
  for (let at = parent.lastIndexOf('/'); at > 0; at = parent.lastIndexOf('/', at - 1)) {
    const prefix = ids.get(parent.slice(0, at))
    if (prefix) return prefix + parent.slice(at)
  }
  return parent
}

/** Replaces string values equal to old ids inside behaviors (entity parameters), everywhere in the scene. */
function remapReferences(doc: SceneDoc, ids: Map<string, string>): SceneDoc {
  if (!ids.size) return doc
  let next = doc
  for (const e of doc.entities) {
    const behaviors = e.components.behaviors
    if (!behaviors) continue
    let changed = false
    const out: Record<string, Record<string, unknown>> = {}
    for (const [name, params] of Object.entries(behaviors)) {
      const p: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(params)) {
        const mapped = typeof v === 'string' ? ids.get(v) : undefined
        if (mapped) changed = true
        p[k] = mapped ?? v
      }
      out[name] = p
    }
    if (changed) next = updateEntity(next, e.id, { components: { behaviors: out } })
  }
  return next
}

/**
 * Saves an object (with its children, behaviors and settings) as a reusable
 * object file and turns it into a linked copy of it. One undo step (the file stays).
 */
export async function saveAsReusable(id: string, options: { path?: string; name?: string } = {}): Promise<string | null> {
  const doc = scene().doc
  const entity = doc && findEntity(doc, id)
  if (!doc || !entity) return null
  const info = copyInfo(doc, id)
  if (info && info.rootId !== id) {
    toast.info(`“${entity.name}” is part of a copy of ${info.name}`, { description: 'Save the whole copy, or unlink it first.' })
    return null
  }
  const name = (options.name ?? entity.name).trim() || 'Object'
  const path = options.path ?? freeObjectPath(name)
  const subtree = [entity, ...descendantsOf(doc, id).map((d) => findEntity(doc, d)!)]
  const compact = linkContext().compact(subtree)
  const ids = readableIds(compact)
  const rootId = ids.get(entity.id)!
  const entities = compact.map((e) => ({
    ...e,
    id: ids.get(e.id)!,
    parent: e.id === entity.id ? null : mapParent(e.parent, ids),
    transform: e.id === entity.id ? { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3, scale: e.transform.scale } : e.transform,
  }))
  const object: ObjectDoc = { format: 'foliage.object', version: 1, id: generateObjectId(), name, entities } as ObjectDoc
  const text = serializeObject(object)
  const parsed = parseObject(text)
  if (!parsed.ok) {
    toast.error('Could not save this object', { description: parsed.error })
    return null
  }
  if (!(await writeText(path, text))) return null
  adoptObject(path, parsed.doc)
  // The scene's object becomes a copy: same id, name, place and size; children become its parts.
  const current = scene().doc
  const still = current && findEntity(current, id)
  if (!current || !still) return path
  const copy: Entity = { id, name: still.name, parent: still.parent, enabled: still.enabled, transform: still.transform, components: { [COPY_KEY]: { file: path, id: object.id } } as Entity['components'] }
  const expanded = linkContext().expand([copy]).entities
  const oldToNew = new Map<string, string>()
  for (const old of subtree) {
    if (old.id === id) continue
    const mapped = mapParent(old.id, ids)
    if (mapped && mapped !== old.id) oldToNew.set(old.id, partId(id, mapped))
  }
  commitWithFile(`Save ${name} as reusable`, (d) => replaceSubtree(remapReferences(d, oldToNew), id, expanded), { path, before: null, after: text })
  scene().select(id)
  toast.success(`Saved ${name} as reusable`, { description: `${path}. Drag it from Assets to place more; change the original and every copy follows.` })
  return path
}

/** Replaces an entity and its subtree by `entities` (first = new root), at the same place in the list. */
function replaceSubtree(doc: SceneDoc, id: string, entities: Entity[]): SceneDoc {
  const doomed = new Set([id, ...descendantsOf(doc, id)])
  // Ordinary children (not part of the old subtree's saved content) stay where they were; here every descendant was saved.
  const index = doc.entities.findIndex((e) => e.id === id)
  const kept = doc.entities.filter((e) => !doomed.has(e.id))
  const at = doc.entities.slice(0, index).filter((e) => !doomed.has(e.id)).length
  return { ...doc, entities: [...kept.slice(0, at), ...entities, ...kept.slice(at)] }
}

// --- placing copies ---------------------------------------------------------------------------

/** Entities of a new copy of an object (root first), with a fresh id, standing at `position`. */
export function newCopyEntities(file: string, options: { position?: Vec3; rotation?: Vec3; scale?: Vec3; parent?: string | null; name?: string; id?: string } = {}): Entity[] | null {
  const template = linkContext().template({ file })
  if ('error' in template) {
    toast.error('This reusable object could not be placed', { description: template.error })
    return null
  }
  const root = template.parts[0]!.entity
  const copy: Entity = {
    id: options.id ?? generateEntityId(),
    name: options.name ?? template.name,
    parent: options.parent ?? null,
    enabled: true,
    transform: { position: options.position ?? [0, 0, 0], rotation: options.rotation ?? root.transform.rotation, scale: options.scale ?? root.transform.scale },
    components: { [COPY_KEY]: { file: template.file, ...(template.id ? { id: template.id } : {}) } } as Entity['components'],
  }
  return linkContext().expand([copy]).entities
}

/** Adds entity groups (each a root and its parts) in one undo step; unique names among siblings. */
export function addGroups(label: string, groups: Entity[][], select = true): string[] {
  const store = scene()
  if (!store.doc || !groups.length) return []
  store.commit(label, (doc) => {
    let next = doc
    for (const group of groups) {
      const [root, ...parts] = group
      next = addEntity(next, root!)
      next = { ...next, entities: [...next.entities, ...parts] }
    }
    return next
  })
  const ids = groups.map((g) => g[0]!.id)
  if (select) scene().select(ids)
  return ids
}

/** What a place, brush or repeat puts down: a reusable object, a model or a Shape. */
export type PlaceSource = string

export function sourceLabel(source: PlaceSource): string {
  if (isObjectPath(source)) return objectLibrary.getState().docs[source]?.name || kitDoc(source)?.name || objectNameFromPath(source)
  if (isModelPath(source)) return modelNameFromPath(source)
  return source.charAt(0).toUpperCase() + source.slice(1)
}

/** Entities for one placed thing from any source. Object sources must be project paths (see materializeObject). */
export function entitiesFor(source: PlaceSource, transform: { position: Vec3; rotation?: Vec3; scale?: Vec3 }, parent: string | null = null): Entity[] | null {
  if (isObjectPath(source)) {
    const made = newCopyEntities(source, { ...transform, parent })
    return made && kitLightsIn2dUnits(made, source, scene().doc)
  }
  const base = { id: generateEntityId(), parent, enabled: true, transform: { position: transform.position, rotation: transform.rotation ?? [0, 0, 0], scale: transform.scale ?? [1, 1, 1] } }
  if (isModelPath(source)) return [{ ...base, name: modelNameFromPath(source), components: { model: ModelComponentSchema.parse({ file: source }) } } as Entity]
  const shape = source as EntityPreset
  if (['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'plane'].includes(shape)) {
    return [{ ...base, name: shape === 'box' ? 'Cube' : sourceLabel(shape), components: { mesh: MeshComponentSchema.parse({ shape }), collider: ColliderComponentSchema.parse({}) } } as Entity]
  }
  return null
}

/**
 * Places a reusable object (or kit object) standing on what is under a
 * viewport point, or in the middle of the view. Resolves the new copy's id.
 */
export async function placeObject(path: string, at?: { x: number; y: number } | { world: Vec3 }): Promise<string | null> {
  const file = await materializeObject(path)
  if (!file) return null
  await ensureObjects([file])
  const viewport = worldViewport()
  // A point of the world (a drop on the paused game) or of the viewport.
  const point = at && 'world' in at ? { position: [...at.world] as Vec3 } : (viewport?.placePoint(at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 })
  const entities = entitiesFor(file, { position: point.position })
  if (!entities) return null
  const [id] = addGroups(`Add ${entities[0]!.name}`, [entities])
  if (id && viewport) await viewport.standOnSurface([id], { amend: true })
  return id ?? null
}

// --- unlink, use the original's value, apply to the original ---------------------------------

/** Turns copies back into ordinary objects (their nested copies stay linked). One undo step. */
export function unlinkCopies(ids: readonly string[]): void {
  const doc = scene().doc
  if (!doc) return
  const roots = ids.filter((id) => {
    const info = copyInfo(doc, id)
    return info && info.rootId === id
  })
  if (!roots.length) {
    toast.info('Only whole copies can be unlinked', { description: 'Select the copy itself (its top object), not one of its parts.' })
    return
  }
  const name = findEntity(doc, roots[0]!)!.name
  scene().commit(roots.length === 1 ? `Unlink ${name}` : `Unlink ${roots.length} copies`, (d) => {
    let next = d
    for (const id of roots) {
      const entity = findEntity(next, id)
      if (entity) next = updateEntity(next, id, { components: { [COPY_KEY]: null } })
    }
    return next
  })
}

/** The original's value of one setting of a copy (undefined when the original has none). */
export function originalValue(info: CopyInfo, setting: string): unknown {
  const part = info.template?.byPath.get(info.path)
  return part ? readSetting(part.entity, setting) : undefined
}

/** "Use the original's value": sets one setting of a copy (root or part) back to the original's. */
export function revertToOriginal(id: string, setting: string): void {
  const doc = scene().doc
  const info = copyInfo(doc, id)
  if (!doc || !info?.template) return
  const value = originalValue(info, setting)
  scene().commit(`Use the original's ${settingLabel(setting)}`, (d) => {
    const entity = findEntity(d, id)
    if (!entity) return d
    const next = writeSetting(entity, setting, value === undefined ? (setting.split('.').length === 1 ? null : undefined) : value)
    return { ...d, entities: d.entities.map((e) => (e.id === id ? next : e)) }
  })
}

/** Every setting of a copy back to the original (removed parts come back). */
export function revertAllToOriginal(rootId: string): void {
  const doc = scene().doc
  const root = doc && findEntity(doc, rootId)
  const link = root && copyOfEntity(root)
  if (!doc || !root || !link) return
  const fresh = linkContext().expand([{ ...root, components: { [COPY_KEY]: { file: link.file, ...(link.id ? { id: link.id } : {}) } } as Entity['components'] }]).entities
  scene().commit(`Use the original for ${root.name}`, (d) => {
    const parts = new Set(descendantsOf(d, rootId).filter((x) => x.startsWith(`${rootId}/`)))
    const ordinary = d.entities.filter((e) => e.id !== rootId && !parts.has(e.id))
    const index = d.entities.findIndex((e) => e.id === rootId)
    const before = d.entities.slice(0, index).filter((e) => !parts.has(e.id))
    return { ...d, entities: [...before, ...fresh, ...ordinary.slice(before.length)] }
  })
}

/** Writes changed settings of a copy into its original; every copy that did not change them follows. */
export async function applyToOriginal(id: string, settings?: readonly string[]): Promise<void> {
  const doc = scene().doc
  const info = copyInfo(doc, id)
  if (!doc || !info?.template) return
  const all = copyChanges(doc, info.rootId)
  if (!all) return
  const keys = settings
    ? settings.map((s) => changeKey(info.path, s))
    : Object.keys(all.changes).filter((k) => info.path === '' || splitChangeKey(k).part === info.path || splitChangeKey(k).part.startsWith(`${info.path}/`))
  const wanted = keys.filter((k) => k in all.changes)
  if (!wanted.length) return
  const file = info.template.file
  const before = await readProjectText(file)
  const original = objectLibrary.getState().docs[file]
  if (!original || before === null) {
    toast.error(`Could not read ${file}`)
    return
  }
  // The original, expanded like a copy, gets the values; then it is written back compact.
  const rootOf = objectRoot(original)
  let entities = linkContext().expand(original.entities).entities
  for (const key of wanted) {
    const { part, setting } = splitChangeKey(key)
    const target = part ? part : rootOf.id
    entities = entities.map((e) => (e.id === target ? writeSetting(e, setting, all.changes[key] ?? undefined) : e))
  }
  const next = { ...original, entities: linkContext().compact(entities) } as ObjectDoc
  let text: string
  try {
    text = serializeObject(next)
  } catch (error) {
    toast.error('Could not change the original', { description: String(error) })
    return
  }
  if (!(await writeText(file, text))) return
  const parsed = parseObject(text)
  if (parsed.ok) adoptObject(file, parsed.doc)
  const count = copiesOf(scene().doc!, file).length
  commitWithFile(wanted.length === 1 ? `Apply ${settingLabel(splitChangeKey(wanted[0]!).setting)} to ${info.name}` : `Apply changes to ${info.name}`, (d) => d, { path: file, before, after: text })
  toast.success(`Changed the original ${info.name}`, { description: count > 1 ? `The other ${count - 1} copies here follow, except where they were changed themselves.` : 'Every copy follows, except where it was changed itself.' })
}

/** Plain words for a setting key: "mesh.color" -> "color", "behaviors.Spin.speed" -> "speed". */
export function settingLabel(setting: string): string {
  if (setting.startsWith('transform.')) return setting.slice(10)
  const parts = setting.split('.')
  const last = parts[parts.length - 1]!
  return last.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

// --- selection --------------------------------------------------------------------------------

/** Selects every copy of the same original as the selected copies (in the open scene). */
export function selectAllCopies(): void {
  const doc = scene().doc
  if (!doc) return
  const files = new Set(scene().selection.map((id) => copyInfo(doc, id)?.file).filter((f): f is string => !!f))
  if (!files.size) {
    toast.info('Select a copy of a reusable object first')
    return
  }
  const ids = [...files].flatMap((file) => copiesOf(doc, file))
  scene().select(ids)
  toast(`${ids.length} ${ids.length === 1 ? 'copy' : 'copies'} selected`)
}

// --- editing the original ---------------------------------------------------------------------

/** Opens a reusable object on its own in the viewport ("Done" returns to the scene). */
export async function editOriginal(pathOrId: string): Promise<void> {
  const doc = scene().doc
  const info = doc && !isObjectPath(pathOrId) ? copyInfo(doc, pathOrId) : null
  const file = info ? (info.template?.file ?? info.file) : pathOrId
  if (isKitPath(file)) {
    const materialized = await materializeObject(file)
    if (materialized) await editOriginal(materialized)
    return
  }
  if (!isObjectPath(file)) return
  const from = scene().path
  const project = projectStore.getState()
  const returnTo = focusStore.getState().returnTo ?? (from && !isObjectPath(from) ? from : project.project?.manifest.mainScene ?? null)
  if (await project.openScene(file)) {
    focusStore.setState({ returnTo, file })
    // Framed by its bounds, not from wherever the camera was.
    for (let i = 0; i < 20 && !worldViewport()?.frameContent(); i++) await new Promise((r) => setTimeout(r, 50))
  }
}

/** Leaves the editing view: back to the scene it was opened from. */
export async function finishEditingOriginal(): Promise<void> {
  const { returnTo } = focusStore.getState()
  const target = returnTo ?? projectStore.getState().project?.manifest.mainScene
  focusStore.setState({ returnTo: null, file: null })
  if (target) await projectStore.getState().openScene(target)
}

// --- replace, group --------------------------------------------------------------------------

/** Replaces the selected objects with another reusable object, model or Shape, keeping place, turn and size. */
export async function replaceSelection(source: PlaceSource): Promise<void> {
  const doc = scene().doc
  if (!doc) return
  const file = isObjectPath(source) ? await materializeObject(source) : source
  if (!file) return
  if (isObjectPath(file)) await ensureObjects([file])
  const targets = topLevelOnly(doc, scene().selection)
  if (!targets.length) return
  const groups: { id: string; entities: Entity[] }[] = []
  for (const id of targets) {
    const e = findEntity(doc, id)
    if (!e) continue
    const made = entitiesFor(file, { position: e.transform.position, rotation: e.transform.rotation, scale: e.transform.scale }, e.parent)
    if (!made) return
    made[0] = { ...made[0]!, name: uniqueName(made[0]!.name, []) }
    groups.push({ id, entities: made })
  }
  scene().commit(targets.length === 1 ? `Replace ${findEntity(doc, targets[0]!)!.name}` : `Replace ${targets.length} objects`, (d) => groups.reduce((next, g) => replaceSubtree(next, g.id, g.entities), d))
  scene().select(groups.map((g) => g.entities[0]!.id))
}

/** Puts the selection in a new group at its middle (Ctrl+G). */
export function groupSelection(): string | null {
  const doc = scene().doc
  if (!doc) return null
  const targets = topLevelOnly(doc, scene().selection)
  if (!targets.length || blocksPartMove(targets)) return null
  const byId = byIdOf(doc)
  const first = byId.get(targets[0]!)!
  const parent = first.parent
  const parentWorld = parent ? worldMatrix(doc, parent, byId) : null
  // The group's origin: the middle of the selection at the lowest point (it stands where they stand).
  const positions = targets.map((id) => worldMatrix(doc, id, byId).elements.slice(12, 15) as Vec3)
  const center: Vec3 = [positions.reduce((s, p) => s + p[0], 0) / positions.length, Math.min(...positions.map((p) => p[1])), positions.reduce((s, p) => s + p[2], 0) / positions.length]
  const groupId = generateEntityId()
  const groupWorld = worldMatrix(doc, targets[0]!, byId).identity().setPosition(...center)
  const groupLocal = localFromWorld(groupWorld, parentWorld)
  scene().commit(targets.length === 1 ? `Group ${first.name}` : `Group ${targets.length} objects`, (d) => {
    const siblings = d.entities.filter((e) => e.parent === parent)
    let next = addEntity(d, { id: groupId, name: 'Group', parent, enabled: true, transform: groupLocal, components: {} }, siblings.indexOf(first))
    for (const id of targets) {
      const local = localFromWorld(worldMatrix(next, id), groupWorld)
      next = { ...next, entities: next.entities.filter((e) => e.id !== id).concat({ ...findEntity(next, id)!, parent: groupId, transform: local }) }
    }
    return next
  })
  scene().select(groupId)
  return groupId
}

/** Takes the selected groups apart: their children move up a level, staying where they are (Ctrl+Shift+G). */
export function ungroupSelection(): void {
  const doc = scene().doc
  if (!doc) return
  const groups = topLevelOnly(doc, scene().selection).filter((id) => {
    const e = findEntity(doc, id)
    return e && doc.entities.some((c) => c.parent === id) && !copyInfo(doc, id)
  })
  if (!groups.length) {
    toast.info('Select a group to take apart', { description: 'A group is an object with objects inside it (not a copy of a reusable object).' })
    return
  }
  const freed: string[] = []
  scene().commit(groups.length === 1 ? `Ungroup ${findEntity(doc, groups[0]!)!.name}` : `Ungroup ${groups.length} groups`, (d) => {
    let next = d
    for (const id of groups) {
      const group = findEntity(next, id)!
      const parentWorld = group.parent ? worldMatrix(next, group.parent) : null
      const children = next.entities.filter((e) => e.parent === id)
      for (const child of children) {
        const local = localFromWorld(worldMatrix(next, child.id), parentWorld)
        next = updateEntity({ ...next, entities: next.entities.map((e) => (e.id === child.id ? { ...e, parent: group.parent } : e)) }, child.id, { transform: local })
        freed.push(child.id)
      }
      // An empty group with nothing of its own goes away.
      if (Object.keys(group.components).length === 0) next = removeEntities(next, [id])
    }
    return next
  })
  scene().select(freed)
}

// --- things added by hand ---------------------------------------------------------------------

/** Presets that stand on the surface in the middle of the view; lights hang above it. */
const STANDING = new Set(['empty', 'box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus', 'model', 'sprite'])
const HANGING: Record<string, number> = { 'point-light': 3, 'spot-light': 3 }

/**
 * Moves an object just added from the Add menu to the surface in the middle
 * of the 3D view (part of the step that added it), standing on it.
 */
export async function settleNew(id: string, preset: string): Promise<void> {
  const viewport = worldViewport()
  const store = scene()
  const doc = store.doc
  if (!viewport || !doc || doc.mode === '2d' || (!STANDING.has(preset) && !(preset in HANGING))) return
  const entity = findEntity(doc, id)
  if (!entity || entity.parent !== null) return
  const point = viewport.placePoint()
  const lift = HANGING[preset] ?? 0
  const position: Vec3 = [point.position[0], point.position[1] + lift, point.position[2]]
  if (store.past.length && !store.gestureBase) sceneStore.setState({ doc: updateEntity(doc, id, { transform: { position } }) })
  if (!lift) await viewport.standOnSurface([id], { amend: true, lean: false })
}
