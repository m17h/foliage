/**
 * Editing a reusable object's file where a copy of it was picked (a robot the
 * game made while playing): its parts get ids of their own,
 * `original:<file>#<part>`, and the inspector's cards take those ids like any
 * other (panels/inspector/edit.ts), so everything a card can change about an
 * object in the scene it can change in the original.
 *
 * A drag shows its value at once (a draft); letting go writes the file as one
 * undo step. The game takes the change into the copies it made
 * (runtime/follow-original.ts), copies in the scene follow as always.
 */
import { create } from 'zustand'
import { isObjectPath, normalizeObjectPath, objectRoot, parseObject, serializeObject, type ObjectDoc } from '@shared/objects/format'
import { isKitPath } from '@shared/objects/kit'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { commitWithFile } from './file-undo'
import { adoptObject, linkContext, objectLibrary } from './library'

const MARK = 'original:'

export const isOriginalId = (id: string | undefined): boolean => !!id && id.startsWith(MARK)
export const originalId = (file: string, part: string): string => `${MARK}${file}#${part}`

export function parseOriginalId(id: string): { file: string; part: string } | null {
  if (!isOriginalId(id)) return null
  const at = id.indexOf('#')
  return at < 0 ? null : { file: id.slice(MARK.length, at), part: id.slice(at + 1) }
}

interface OriginalsState {
  /** Values being changed now (a drag, a file still being written), by file. */
  drafts: Record<string, SceneDoc>
  /** Counts every change of a draft or a file: cards showing an original draw again. */
  version: number
}

export const useOriginals = create<OriginalsState>(() => ({ drafts: {}, version: 0 }))
objectLibrary.subscribe((now, before) => {
  if (now.docs !== before.docs) useOriginals.setState((s) => ({ version: s.version + 1 }))
})

function setDraft(file: string, doc: SceneDoc | null): void {
  useOriginals.setState((s) => {
    const drafts = { ...s.drafts }
    if (doc) drafts[file] = doc
    else delete drafts[file]
    return { drafts, version: s.version + 1 }
  })
}

const read = new WeakMap<ObjectDoc, { context: unknown; doc: SceneDoc }>()

/** A reusable object of the project as a document of its parts (copies inside it expanded), or null when it can't be changed here. */
export function originalDoc(file: string): SceneDoc | null {
  const path = normalizeObjectPath(file)
  const draft = useOriginals.getState().drafts[path]
  if (draft) return draft
  const object = objectLibrary.getState().docs[path]
  // Built into Foliage, not read, or open in the editor itself (changed there).
  if (!object || isKitPath(file) || sceneStore.getState().path === path) return null
  const context = linkContext()
  const known = read.get(object)
  if (known?.context === context) return known.doc
  const entities = context.expand(object.entities).entities.map((e) => ({ ...e, id: originalId(path, e.id), parent: e.parent === null ? null : originalId(path, e.parent) }))
  const doc: SceneDoc = { ...createEmptyScene(object.name, sceneStore.getState().doc?.mode ?? '3d'), entities }
  read.set(object, { context, doc })
  return doc
}

export function originalEntity(id: string): Entity | undefined {
  const at = parseOriginalId(id)
  return at ? originalDoc(at.file)?.entities.find((e) => e.id === id) : undefined
}

/** The id of the whole object in its file. */
export function originalRootId(file: string): string | null {
  const path = normalizeObjectPath(file)
  const object = isObjectPath(path) ? objectLibrary.getState().docs[path] : undefined
  return object && originalDoc(path) ? originalId(path, objectRoot(object).id) : null
}

/** Shows a change without keeping it yet (while a value is dragged). */
export function draftOriginal(file: string, update: (doc: SceneDoc) => SceneDoc): void {
  const doc = originalDoc(file)
  if (doc) setDraft(file, update(doc))
}

export function dropDraft(file: string): void {
  if (useOriginals.getState().drafts[file]) setDraft(file, null)
}

let writing: Promise<void> = Promise.resolve()

/** Changes the original: one undo step, written to its file. */
export function commitOriginal(file: string, label: string, update: (doc: SceneDoc) => SceneDoc): void {
  const doc = originalDoc(file)
  if (!doc) return
  const next = update(doc)
  if (next === doc && !useOriginals.getState().drafts[file]) return
  setDraft(file, next)
  writing = writing.then(() => write(file, label, next)).catch((error: unknown) => {
    dropDraft(file)
    toast.error('Could not change the original', { description: error instanceof Error ? error.message : String(error) })
  })
}

/** Resolves when every change made so far is in its file (tests). */
export const originalsSettled = (): Promise<void> => writing

async function write(file: string, label: string, doc: SceneDoc): Promise<void> {
  const object = objectLibrary.getState().docs[file]
  const before = await readProjectText(file)
  if (!object || before === null) throw new Error(`${file} could not be read.`)
  const plain = (id: string) => parseOriginalId(id)?.part ?? id
  const entities = linkContext().compact(doc.entities.map((e) => ({ ...e, id: plain(e.id), parent: e.parent === null ? null : plain(e.parent) })))
  const after = serializeObject({ ...object, entities } as ObjectDoc)
  const parsed = parseObject(after)
  if (!parsed.ok) throw new Error(parsed.error)
  if (after !== before) {
    const result = await bridge.invoke('project:writeFile', file, after)
    if (!result.ok) throw new Error(result.error)
    adoptObject(file, parsed.doc)
    commitWithFile(label, (d) => d, { path: file, before, after })
  }
  // A newer change may be on its way: its draft stays.
  if (useOriginals.getState().drafts[file] === doc) setDraft(file, null)
}
