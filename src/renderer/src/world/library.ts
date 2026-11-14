/**
 * The editor's reusable objects: every `.object.json` of the open project
 * (read when the project opens and whenever one changes), plus the built-in
 * starter kit. Scenes in memory hold copies expanded against one version of
 * these files (`context`); when a file changes, every document the scene
 * store holds (the open one, the saved one, the whole undo history) is
 * rebased onto the new version in the same step, so copies follow their
 * original and saving still writes exactly what each copy changed.
 */
import { create } from 'zustand'
import type { SceneDoc } from '@shared/scene'
import { copyOfEntity, isObjectPath, normalizeObjectPath, parseObject, type ObjectDoc } from '@shared/objects/format'
import { LinkContext, linkedFiles, rebase, type LinkProblem, type ObjectSource } from '@shared/objects/link'
import { KIT_PREFIX, kitDoc } from '@shared/objects/kit'
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { sceneStore, type SceneState } from '@/store/scene'

export interface LibraryState {
  /** Parsed object files by project path. */
  docs: Record<string, ObjectDoc>
  /** Files that could not be read or are not valid, with the reason. */
  errors: Record<string, string>
  /** Bumped on every change (thumbnails, Assets). */
  version: number
  /** Versions per file (thumbnails of one object redraw when it or what it uses changes). */
  fileVersions: Record<string, number>
  /** Copies of the open scene whose original could not be found. */
  problems: LinkProblem[]
}

export const useObjectLibrary = create<LibraryState>(() => ({ docs: {}, errors: {}, version: 0, fileVersions: {}, problems: [] }))
export const objectLibrary = useObjectLibrary

function sourceFor(docs: Record<string, ObjectDoc>): ObjectSource {
  const byId = new Map<string, string>()
  for (const [path, doc] of Object.entries(docs)) if (doc.id && !byId.has(doc.id)) byId.set(doc.id, path)
  return {
    resolve(link) {
      if (link.file.startsWith(KIT_PREFIX)) {
        const doc = kitDoc(link.file)
        return doc ? { path: link.file, doc } : null
      }
      const path = normalizeObjectPath(link.file)
      const doc = docs[path]
      if (doc) return { path, doc }
      const moved = link.id ? byId.get(link.id) : undefined
      return moved ? { path: moved, doc: docs[moved]! } : null
    },
  }
}

let context = new LinkContext(sourceFor({}))

/** Templates, expansion and compaction against the object files as they are now. */
export function linkContext(): LinkContext {
  return context
}

/** Installs new object files and rebases every document of the scene store onto them. */
function install(docs: Record<string, ObjectDoc>, errors: Record<string, string>, changed: readonly string[]): void {
  const before = context
  const after = new LinkContext(sourceFor(docs))
  context = after
  const versions = { ...objectLibrary.getState().fileVersions }
  for (const path of changed) versions[path] = (versions[path] ?? 0) + 1
  objectLibrary.setState((s) => ({ docs, errors, version: s.version + 1, fileVersions: versions }))
  rebaseStore(before, after, changed)
}

function rebaseStore(before: LinkContext, after: LinkContext, changed: readonly string[]): void {
  const state = sceneStore.getState()
  if (!state.doc) return
  const touched = new Set(changed)
  /** A copy whose original (or something inside it) changed, or that could not be resolved before. */
  const affected = (doc: SceneDoc) =>
    doc.entities.some((e) => {
      const link = copyOfEntity(e)
      if (!link) return false
      const template = before.template(link)
      return 'error' in template || [...template.uses].some((file) => touched.has(file))
    })
  const memo = new Map<SceneDoc, SceneDoc>()
  let problems: LinkProblem[] = []
  const convert = (doc: SceneDoc | null): SceneDoc | null => {
    if (!doc) return doc
    const hit = memo.get(doc)
    if (hit) return hit
    if (!affected(doc)) {
      memo.set(doc, doc)
      return doc
    }
    const result = rebase(doc.entities, before, after)
    if (doc === state.doc) problems = result.problems
    const next = { ...doc, entities: result.entities }
    memo.set(doc, next)
    return next
  }
  const patch: Partial<SceneState> = {
    doc: convert(state.doc),
    savedDoc: convert(state.savedDoc),
    gestureBase: convert(state.gestureBase),
    past: state.past.map((entry) => ({ ...entry, doc: convert(entry.doc)! })),
    future: state.future.map((entry) => ({ ...entry, doc: convert(entry.doc)! })),
  }
  if (patch.doc === state.doc) return
  sceneStore.setState(patch)
  objectLibrary.setState({ problems })
}

async function readObject(path: string): Promise<{ doc: ObjectDoc } | { error: string }> {
  const text = await readProjectText(path)
  if (text === null) return { error: 'The file could not be read.' }
  const parsed = parseObject(text)
  return parsed.ok ? { doc: parsed.doc } : { error: parsed.error }
}

/** Object files in a project file tree. */
function objectPaths(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'directory') objectPaths(node.children ?? [], out)
    else if (isObjectPath(node.path)) out.push(node.path)
  }
  return out
}

let generation = 0

/** Reads `paths` (and the object files they name, nested) into the library. */
export async function ensureObjects(paths: readonly string[]): Promise<void> {
  const session = generation
  const docs = { ...objectLibrary.getState().docs }
  const errors = { ...objectLibrary.getState().errors }
  const changed: string[] = []
  let queue = [...new Set(paths.filter((p) => !p.startsWith(KIT_PREFIX)).map(normalizeObjectPath))].filter((p) => !docs[p] && !errors[p])
  for (let round = 0; round < 12 && queue.length; round++) {
    const results = await Promise.all(queue.map(async (path) => [path, await readObject(path)] as const))
    if (session !== generation) return
    const next: string[] = []
    for (const [path, result] of results) {
      changed.push(path)
      if ('doc' in result) {
        docs[path] = result.doc
        delete errors[path]
        for (const file of linkedFiles(result.doc.entities)) {
          const nested = normalizeObjectPath(file)
          if (!file.startsWith(KIT_PREFIX) && !docs[nested] && !errors[nested] && !queue.includes(nested)) next.push(nested)
        }
      } else {
        errors[path] = result.error
        delete docs[path]
      }
    }
    queue = next
  }
  if (changed.length) install(docs, errors, changed)
}

/** Reads one file again (it changed on disk or was written by the editor). */
export async function reloadObject(path: string): Promise<void> {
  const session = generation
  const result = await readObject(path)
  if (session !== generation) return
  const state = objectLibrary.getState()
  const docs = { ...state.docs }
  const errors = { ...state.errors }
  if ('doc' in result) {
    if (JSON.stringify(docs[path]) === JSON.stringify(result.doc)) return
    docs[path] = result.doc
    delete errors[path]
  } else {
    // Keep the last good version while a file is being written or is broken: copies keep their look.
    errors[path] = result.error
    if (!docs[path]) return void objectLibrary.setState({ errors })
  }
  install(docs, errors, [path])
  for (const file of linkedFiles(docs[path]?.entities ?? [])) if (!docs[normalizeObjectPath(file)]) void ensureObjects([file])
}

/** Puts a document the editor just wrote into the library without reading it back. */
export function adoptObject(path: string, doc: ObjectDoc): void {
  const state = objectLibrary.getState()
  if (JSON.stringify(state.docs[path]) === JSON.stringify(doc)) return
  const errors = { ...state.errors }
  delete errors[path]
  install({ ...state.docs, [path]: doc }, errors, [path])
}

function removeObject(path: string): void {
  const state = objectLibrary.getState()
  if (!state.docs[path] && !state.errors[path]) return
  const docs = { ...state.docs }
  const errors = { ...state.errors }
  delete docs[path]
  delete errors[path]
  install(docs, errors, [path])
}

/** Every object of the project, by path, sorted by name. */
export function projectObjects(): { path: string; doc: ObjectDoc }[] {
  return Object.entries(objectLibrary.getState().docs)
    .map(([path, doc]) => ({ path, doc }))
    .sort((a, b) => (a.doc.name || a.path).localeCompare(b.doc.name || b.path))
}

/** Starts following the open project's object files. Returns the stop function. */
export function startObjectLibrary(): () => void {
  const reset = () => {
    generation++
    context = new LinkContext(sourceFor({}))
    objectLibrary.setState({ docs: {}, errors: {}, version: objectLibrary.getState().version + 1, fileVersions: {}, problems: [] })
  }
  let known = new Set<string>()
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) {
      reset()
      known = new Set()
    }
    if (state.files !== previous.files && state.project) {
      // New and renamed files are read; a removed file stays known until the watcher says it is gone.
      const paths = objectPaths(state.files)
      const fresh = paths.filter((p) => !known.has(p))
      known = new Set(paths)
      if (fresh.length) void ensureObjects(fresh)
    }
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory || !isObjectPath(event.path)) return
    if (event.kind === 'removed') removeObject(event.path)
    else void reloadObject(event.path)
  })
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
  }
}
