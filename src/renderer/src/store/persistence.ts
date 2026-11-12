/** Keeps editor edits and external scene files in sync without normalizing disk loads. */
import { serializeScene, type SceneDoc } from '@shared/scene'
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

async function saveNow(): Promise<void> {
  if (inFlight) return inFlight.promise
  const { doc, path, savedDoc, gestureBase } = sceneStore.getState()
  if (!doc || !path || doc === savedDoc || gestureBase || blocked || reading) return
  const session = generation
  const revision = diskRevision
  const current = () => session === generation && sceneStore.getState().path === path
  let text: string
  try {
    text = serializeScene(doc)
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
        if (revision === diskRevision) sceneStore.getState().markSaved(doc, text)
        else await reloadFromDisk(path)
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
  if (running && !blocked && !reading && sceneStore.getState().doc !== failedDoc &&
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
    const result = await bridge.invoke('project:readScene', path)
    const state = sceneStore.getState()
    if (session !== generation || id !== readId || state.path !== path) return
    // A watcher echo can arrive before the write acknowledgement. Keep newer local edits.
    if (result.ok && (result.text === baselineText || result.text === writingText || result.text === state.savedText ||
      (inFlight?.generation === session && inFlight.revision === diskRevision && result.text === inFlight.text))) {
      blocked = false
      state.setFileError(null)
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
    state.replaceFromDisk(result.doc, result.text)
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
    reading = false
    blocked = false
    failedDoc = null
    clearTimeout(saveTimer)
  }
  reset()
  const unsubscribeStore = sceneStore.subscribe((state, previous) => {
    if (state.path !== previous.path || !state.doc ||
      (state.doc !== previous.doc && state.savedDoc === state.doc && !state.past.length)) reset()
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
      state.doc === failedDoc || state.gestureBase || blocked || reading) return
  } while (true)
}
