/**
 * Keeps editor edits and external scene files in sync without normalizing disk loads.
 *
 * A change made to the scene file elsewhere (Claude writing it, a restore, another
 * program) replaces the open scene, never silently:
 * - while the user is dragging, it waits until the drag ends (nothing is saved meanwhile,
 *   so the file's new content is not written over);
 * - it is an undo step ("External change"): Undo brings back what the editor showed;
 * - when it replaces edits that were not saved yet, listeners of
 *   `onUnsavedEditsReplaced` are told (the app shows a short notice).
 */
import type { SceneDoc } from '@shared/scene'
import { readForEditor, serializeForDisk } from '@/world/scene-io'
import { bridge } from '@/lib/bridge'
import { projectStore } from './project'
import { sceneStore } from './scene'

const AUTOSAVE_DELAY_MS = 250
const FILE_TREE_REFRESH_DELAY_MS = 200

let saveTimer: ReturnType<typeof setTimeout> | undefined
let treeTimer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let diskRevision = 0
let readId = 0
let reading = false
let blocked = false
let running = false
let failedDoc: SceneDoc | null = null
let inFlight: { generation: number; revision: number; text: string; promise: Promise<void> } | null = null
/**
 * The last text this editor wrote to the open file, and the document it came from.
 * Only suppress echoes until a newer external baseline is installed. An undo
 * of that external change can legitimately restore our earlier bytes.
 */
let written: { generation: number; path: string; text: string; doc: SceneDoc } | null = null
/** A changed scene file read during a drag: reloaded when the drag ends (saving waits for it). */
let pendingReload: string | null = null

export interface UnsavedEditsReplaced {
  /** Undoes the reload (brings the user's version back) while it is still the last step. */
  undo(): void
}
const replacedListeners = new Set<(event: UnsavedEditsReplaced) => void>()

/** Called whenever a change from disk replaces edits the editor had not saved yet. */
export function onUnsavedEditsReplaced(listener: (event: UnsavedEditsReplaced) => void): () => void {
  replacedListeners.add(listener)
  return () => replacedListeners.delete(listener)
}

async function saveNow(): Promise<void> {
  if (inFlight) return inFlight.promise
  const { doc, path, savedDoc, gestureBase } = sceneStore.getState()
  if (!doc || !path || doc === savedDoc || gestureBase || blocked || reading || pendingReload) return
  const session = generation
  const revision = diskRevision
  const current = () => session === generation && sceneStore.getState().path === path
  let text: string
  try {
    text = serializeForDisk(path, doc)
  } catch (err) {
    sceneStore.getState().setFileError(String(err))
    failedDoc = doc
    return
  }
  const write = async () => {
    let success = false
    try {
      const result = await bridge.invoke('project:writeFile', path, text)
      if (!current()) return
      if (result.ok) {
        success = true
        failedDoc = null
        written = { generation: session, path, text, doc }
        if (revision === diskRevision) sceneStore.getState().markSaved(doc, text)
        else {
          await reloadFromDisk(path)
          if (current() && written?.doc === doc && sceneStore.getState().savedText !== text) written = null
        }
      } else {
        failedDoc = doc
        sceneStore.getState().setFileError(result.error)
      }
    } catch (err) {
      if (current()) {
        failedDoc = doc
        sceneStore.getState().setFileError(String(err))
      }
    } finally {
      inFlight = null
      // Never retry failures in a tight loop; a new edit or explicit flush may retry.
      if ((current() && (success || sceneStore.getState().doc !== doc) || session !== generation) &&
        sceneStore.getState().doc !== sceneStore.getState().savedDoc) scheduleSave()
    }
  }
  // Defer invocation until the echo-suppression record has been installed.
  const promise = Promise.resolve().then(write)
  inFlight = { generation: session, revision, text, promise }
  return promise
}

function scheduleSave(): void {
  clearTimeout(saveTimer)
  if (running && !blocked && !reading && !pendingReload && sceneStore.getState().doc !== failedDoc &&
    !projectStore.getState().busy) saveTimer = setTimeout(() => void saveNow(), AUTOSAVE_DELAY_MS)
}

async function reloadFromDisk(path: string): Promise<void> {
  const session = generation
  const id = ++readId
  const baselineText = sceneStore.getState().savedText
  const writingText = inFlight?.generation === session && inFlight.revision === diskRevision ? inFlight.text : null
  reading = true
  clearTimeout(saveTimer)
  try {
    const result = await readForEditor(path)
    const state = sceneStore.getState()
    if (session !== generation || id !== readId || state.path !== path) return
    // A watcher echo can arrive before the write acknowledgement. Keep newer local edits.
    if (result.ok && (result.text === baselineText || result.text === writingText || result.text === state.savedText ||
      (inFlight?.generation === session && inFlight.revision === diskRevision && result.text === inFlight.text))) {
      blocked = false
      state.setFileError(null)
      return
    }
    // Our own last write, whenever its echo arrives: the file holds that document. Never an external change;
    // if the editor has moved on since (an undo), the document it shows is written after this read.
    if (result.ok && written && written.generation === session && written.path === path && result.text === written.text) {
      blocked = false
      state.setFileError(null)
      if (state.savedText !== written.text) state.markSaved(written.doc, written.text)
      return
    }
    diskRevision++
    if (!result.ok) {
      blocked = true
      state.setFileError(result.error)
      return
    }
    blocked = false
    failedDoc = null
    if (state.gestureBase) {
      // Never cut a drag short: the file is read again when it ends.
      pendingReload = path
      return
    }
    pendingReload = null
    const unsaved = !!state.doc && state.doc !== state.savedDoc
    written = null
    state.replaceFromDisk(result.doc, result.text)
    const step = sceneStore.getState().past.at(-1)
    if (unsaved && step) {
      const event: UnsavedEditsReplaced = {
        undo: () => {
          const now = sceneStore.getState()
          if (now.path === path && now.past.at(-1)?.id === step.id) now.undo()
        },
      }
      for (const listener of replacedListeners) listener(event)
    }
  } catch (err) {
    if (session === generation && id === readId) {
      blocked = true
      diskRevision++
      sceneStore.getState().setFileError(String(err))
    }
  } finally {
    if (session === generation && id === readId) {
      reading = false
      const state = sceneStore.getState()
      if (!blocked && state.doc !== state.savedDoc && state.doc !== failedDoc) scheduleSave()
    }
  }
}

/** Starts syncing. Call once at startup; returns a function that stops it. */
export function startPersistence(): () => void {
  running = true
  const reset = () => {
    generation++
    readId++
    written = null
    reading = false
    blocked = false
    failedDoc = null
    pendingReload = null
    clearTimeout(saveTimer)
  }
  reset()
  const unsubscribeStore = sceneStore.subscribe((state, previous) => {
    // A document loaded anew (no history either way). Undoing back to the loaded document is not one:
    // it leaves something to redo, and a write of the undone edit may still be on its way.
    if (state.path !== previous.path || !state.doc ||
      (state.doc !== previous.doc && state.savedDoc === state.doc && !state.past.length && !state.future.length)) reset()
    if (pendingReload && !state.gestureBase && state.path === pendingReload) {
      // The drag that held back a change from disk is over: apply it now, before anything is saved.
      const path = pendingReload
      pendingReload = null
      clearTimeout(saveTimer)
      void reloadFromDisk(path)
      return
    }
    if (state.doc === previous.doc && state.gestureBase === previous.gestureBase) return
    clearTimeout(saveTimer)
    if (state.doc && state.doc !== state.savedDoc && !state.gestureBase) scheduleSave()
  })
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project !== previous.project) reset()
    if (state.busy) clearTimeout(saveTimer)
    else if (previous.busy && sceneStore.getState().doc !== sceneStore.getState().savedDoc) scheduleSave()
  })
  const unsubscribeFiles = bridge.on('project:fileChanged', (event) => {
    const { path } = sceneStore.getState()
    const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(projectStore.getState().project?.path ?? '')
    const pathKey = (value: string) => {
      const parts: string[] = []
      for (const part of value.replaceAll('\\', '/').split('/')) {
        if (part === '..') parts.pop()
        else if (part && part !== '.') parts.push(part)
      }
      const normalized = parts.join('/')
      return windows ? normalized.toLowerCase() : normalized
    }
    const file = path ? pathKey(path) : null
    const changed = pathKey(event.path)
    if (path && !projectStore.getState().busy &&
      ((!event.isDirectory && changed === file) ||
        (event.isDirectory && event.kind === 'removed' && file?.startsWith(changed + '/')))) {
      // Missing/renamed scenes are read errors, not invitations to recreate the file.
      void reloadFromDisk(path)
    }
    if (event.kind !== 'changed') {
      clearTimeout(treeTimer)
      treeTimer = setTimeout(() => void projectStore.getState().refreshFiles().catch(() => undefined), FILE_TREE_REFRESH_DELAY_MS)
    }
  })
  if (sceneStore.getState().doc !== sceneStore.getState().savedDoc) scheduleSave()
  return () => {
    running = false
    reset()
    unsubscribeStore()
    unsubscribeProject()
    unsubscribeFiles()
    clearTimeout(treeTimer)
  }
}

/** Waits for in-flight writes as well as edits made while those writes were pending. */
export async function flushPendingSave(): Promise<void> {
  clearTimeout(saveTimer)
  const session = generation
  if (inFlight) {
    await inFlight.promise
    if (session !== generation || sceneStore.getState().doc === failedDoc) return
  }
  do {
    await saveNow()
    const state = sceneStore.getState()
    if (session !== generation || !state.doc || state.doc === state.savedDoc ||
      state.doc === failedDoc || state.gestureBase || blocked || reading || pendingReload) return
  } while (true)
}
