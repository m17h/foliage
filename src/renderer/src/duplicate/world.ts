/**
 * Duplicate as unique: another object like the selected one that shares
 * nothing with it. A copy of a reusable object gets a new original of its own
 * (looking exactly like the copy that was duplicated, its own changes
 * included) and links to that; any object gets copies of the files it is made
 * of (shared/duplicate/rules.ts). One undo step: the objects and the files go
 * and come back together (world/file-undo.ts).
 *
 * Plain Duplicate stays what it was: another one of the same.
 */
import type { Entity, SceneDoc } from '@shared/scene'
import { descendantsOf, duplicateEntities, findEntity, topLevelOnly, uniqueName } from '@shared/scene-ops'
import { COPY_KEY, OBJECTS_DIR, copyOfEntity, objectRoot, serializeObject, type CopyOf, type ObjectDoc } from '@shared/objects/format'
import { applyChanges, sameValue, splitChangeKey, type LinkContext } from '@shared/objects/link'
import { mapStrings } from '@shared/duplicate/json-text'
import { isKitPiece, sharesAssets } from '@shared/duplicate/rules'
import { toast } from '@/components/ui'
import { assetsStore } from '@/panels/assets/assets-store'
import { getFileIndex, parentFolder } from '@/panels/assets/file-index'
import { copiesInPausedGame } from '@/play/edit/actions'
import { pausedEditing } from '@/play/edit/store'
import { editorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { commitWithMadeFiles } from '@/world/file-undo'
import { linkContext, objectLibrary } from '@/world/library'
import { foldersOf, makePlanned, newPlan, removeMade, saveEverything } from './files'

const scene = () => sceneStore.getState()

const subtree = (doc: SceneDoc, id: string): Entity[] => [id, ...descendantsOf(doc, id)].map((e) => findEntity(doc, e)!)

/** Whether a plain duplicate of these objects shares anything with them (else both commands do the same). */
export function sharesSomething(doc: SceneDoc | null, ids: readonly string[]): boolean {
  if (!doc || !ids.length) return false
  const files = getFileIndex(projectStore.getState().files).byPath
  return topLevelOnly(doc, ids.filter((id) => findEntity(doc, id))).some((id) => sharesAssets(subtree(doc, id), (p) => files.get(p)?.kind === 'file'))
}

// --- a copy's own changes, in its new original ------------------------------------------------------

/** A setting that names an object of this scene belongs to the placed copy, not to a file used in any scene. */
function namesAnObject(value: unknown, ids: ReadonlySet<string>): boolean {
  let found = false
  mapStrings(value, (text) => {
    if (ids.has(text)) found = true
    return undefined
  })
  return found
}

/** The original with one copy's changes made in it. */
export function withOwnChanges(original: ObjectDoc, link: Pick<CopyOf, 'changes' | 'removed'>, context: LinkContext): ObjectDoc {
  const byPart = new Map<string, Record<string, unknown>>()
  const rootId = objectRoot(original).id
  for (const [key, value] of Object.entries(link.changes ?? {})) {
    const { part, setting } = splitChangeKey(key)
    const id = part || rootId
    byPart.set(id, { ...byPart.get(id), [setting]: value })
  }
  let entities = context.expand(original.entities).entities
  const gone = new Set(link.removed ?? [])
  for (let size = -1; size !== gone.size; ) {
    size = gone.size
    for (const e of entities) if (e.parent !== null && gone.has(e.parent)) gone.add(e.id)
  }
  entities = entities.filter((e) => !gone.has(e.id)).map((e) => (byPart.has(e.id) ? applyChanges(e, byPart.get(e.id)!) : e))
  return { ...original, entities: context.compact(entities) } as ObjectDoc
}

// --- the command ------------------------------------------------------------------------------------

export interface UniqueOptions {
  /** Objects to duplicate (default: the selection). */
  ids?: readonly string[]
  /** Name of the new object, its original and its files ("Ice bat"). */
  name?: string
}

export interface UniqueResult {
  objects: { id: string; name: string }[]
  /** Project files made for them. */
  files: string[]
}

/** Every name a new object should not have: its neighbours' and the reusable objects'. */
function takenNames(doc: SceneDoc, parent: string | null): Set<string> {
  return new Set([...doc.entities.filter((e) => e.parent === parent).map((e) => e.name), ...Object.values(objectLibrary.getState().docs).map((d) => d.name)])
}

/** Duplicates objects so that nothing is shared with them. Throws with a plain reason; nothing changes then. */
export async function makeUnique(options: UniqueOptions = {}): Promise<UniqueResult> {
  const start = scene().doc
  if (!start) throw new Error('Open a scene first.')
  const wanted = options.ids ?? scene().selection
  const missing = wanted.find((id) => !findEntity(start, id))
  if (!wanted.length || missing) throw new Error(missing ? `There is no object "${missing}" in this scene.` : 'Select an object to duplicate first.')
  const tops = topLevelOnly(start, wanted)
  const context = linkContext()
  const path = scene().path

  // Names first: an object, its original and its files are called the same.
  const names = new Map<string, string>()
  for (const id of tops) {
    const entity = findEntity(start, id)!
    const taken = takenNames(start, entity.parent)
    for (const name of names.values()) taken.add(name)
    names.set(id, uniqueName(options.name?.trim() || entity.name, taken))
  }

  const chosen = !!options.name?.trim()
  const groups = tops.map((id) => ({ id, entities: context.compact(subtree(start, id)) }))
  /** How many of these objects are copies of each original: one original takes over the changes of one copy only. */
  const uses = new Map<string, number>()
  for (const { entities } of groups) {
    for (const e of entities) {
      const link = copyOfEntity(e)
      const template = link && context.template(link)
      if (template && !('error' in template)) uses.set(template.file, (uses.get(template.file) ?? 0) + 1)
    }
  }
  const sceneIds = new Set(start.entities.map((e) => e.id))
  /** Original -> the changes its copy has in it from the start. */
  const taken = new Map<string, Record<string, unknown>>()

  const saved = await saveEverything()
  const plan = await newPlan()
  for (const { id, entities } of groups) {
    const top = findEntity(start, id)!
    const name = names.get(id)!
    for (const e of entities) {
      const link = copyOfEntity(e)
      const template = link && context.template(link)
      if (!link || !template || 'error' in template) continue
      const { file } = template
      const original = objectLibrary.getState().docs[file]
      // Kit pieces placed inside something stay linked (nothing can paint over built-in art).
      if (!original || (e.id !== id && isKitPiece(file)) || plan.copyOf(file)) continue
      if (uses.get(file) === 1) {
        const changes = Object.fromEntries(Object.entries(link.changes ?? {}).filter(([, v]) => !namesAnObject(v, sceneIds)))
        if (Object.keys(changes).length || link.removed?.length) {
          plan.useText(file, serializeObject(withOwnChanges(original, { changes, removed: link.removed }, context)))
          taken.set(file, changes)
        }
      }
      const rename = e.id === id ? { from: original.name, to: name, chosen } : { from: top.name, to: name }
      await plan.copy(file, { rename, ...(isKitPiece(file) ? { folder: OBJECTS_DIR } : {}) })
    }
    await plan.copyUsed(
      entities.map((e) => e.components),
      { rename: { from: top.name, to: name, chosen } },
    )
  }

  const made = (await plan.files()).length ? await makePlanned(plan, saved) : { files: [], folders: [] }

  // The scene may have changed while the files were made.
  const doc = scene().doc
  const still = doc && scene().path === path ? tops.filter((id) => findEntity(doc, id)) : []
  if (!doc || !still.length) {
    if (made.files.length) await removeMade(made)
    throw new Error('The object is gone, so nothing was duplicated.')
  }
  const copies = (pausedEditing() ? copiesInPausedGame(doc, still) : null) ?? duplicateEntities(doc, still)
  const now = linkContext()
  let next = copies.doc
  const objects = copies.newIds.map((id, i) => {
    const name = names.get(still[i]!)!
    const entities = now.compact(subtree(next, id)).map((e): Entity => {
      const link = copyOfEntity(e)
      const template = link && now.template(link)
      const own = template && !('error' in template) ? taken.get(template.file) : undefined
      const components = own
        ? { ...e.components, [COPY_KEY]: { file: link!.file, id: link!.id, changes: Object.fromEntries(Object.entries(link!.changes ?? {}).filter(([k, v]) => !(k in own && sameValue(own[k], v)))) } }
        : e.components
      const isKitInside = !!link && e.id !== id && isKitPiece(link.file)
      const repointed = plan.repoint(components) as Record<string, unknown>
      // A kit piece inside stays linked even when the object itself is a copy of the same piece.
      if (isKitInside) repointed[COPY_KEY] = { ...(repointed[COPY_KEY] as object), file: link.file, ...(link.id ? { id: link.id } : {}) }
      return { ...e, ...(e.id === id ? { name } : {}), components: repointed as Entity['components'] }
    })
    const old = new Set([id, ...descendantsOf(next, id)])
    const at = next.entities.findIndex((e) => e.id === id)
    const before = next.entities.slice(0, at).filter((e) => !old.has(e.id))
    const after = next.entities.slice(at).filter((e) => !old.has(e.id))
    next = { ...next, entities: [...before, ...now.expand(entities).entities, ...after] }
    return { id, name }
  })
  const label = objects.length === 1 ? `Duplicate ${findEntity(doc, still[0]!)!.name} as unique` : `Duplicate ${objects.length} objects as unique`
  commitWithMadeFiles(label, () => next, made)
  scene().select(objects.map((o) => o.id))
  return { objects, files: made.files }
}

let busy = false

/** The menu command: duplicates what is selected and says what was made and where. */
export async function duplicateAsUnique(): Promise<void> {
  const doc = scene().doc
  const tops = doc ? topLevelOnly(doc, scene().selection) : []
  // A held or doubled key makes one copy.
  if (busy || !doc || !tops.length) return
  const original = findEntity(doc, tops[0]!)!.name
  busy = true
  try {
    const { objects, files } = await makeUnique()
    const what = objects.length === 1 ? `“${objects[0]!.name}”` : `${objects.length} unique objects`
    if (!files.length) {
      toast.success(`Made ${what}`, { description: 'It uses no files that could be shared, so a plain Duplicate does the same.' })
      return
    }
    const from = objects.length === 1 ? original : 'the originals'
    const main = files[files.length - 1]!
    toast.success(`Made ${what}`, {
      description: `A separate copy: changing it never changes ${from}. Its ${files.length === 1 ? 'file is' : `${files.length} files are`} in ${foldersOf(files)}.`,
      action: {
        label: 'Show in Assets',
        onClick: () => {
          editorStore.getState().showBottomTab('assets')
          assetsStore.getState().revealFiles(parentFolder(main), [main])
        },
      },
    })
  } catch (error) {
    toast.error(`Could not duplicate ${tops.length === 1 ? original : 'these objects'} as unique`, { description: error instanceof Error ? error.message : String(error) })
  } finally {
    busy = false
  }
}
