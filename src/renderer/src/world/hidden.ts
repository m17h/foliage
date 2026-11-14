/**
 * Hidden in the editor: H and the eye in the Objects panel hide objects from
 * the viewport while you work (not drawn, not picked) without changing the
 * game. The inspector's checkbox stays the one that turns an object off in
 * the game.
 *
 * This is the editor's state for the scene, kept per project and scene on
 * this computer (like the camera view), never in the scene file.
 */
import { create } from 'zustand'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'

const STORAGE_KEY = 'foliage.world.hidden'
const EMPTY: ReadonlySet<string> = new Set()

interface HiddenState {
  /** Scope of `ids`: "<project folder>|<scene path>". */
  scope: string
  ids: ReadonlySet<string>
}

export const hiddenStore = create<HiddenState>(() => ({ scope: '', ids: EMPTY }))

function readAll(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

function writeScope(scope: string, ids: ReadonlySet<string>): void {
  try {
    const all = readAll()
    if (ids.size) all[scope] = [...ids]
    else delete all[scope]
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Storage may be unavailable: hiding still works until the editor closes.
  }
}

function currentScope(): string {
  const project = projectStore.getState().project?.path ?? ''
  const path = sceneStore.getState().path ?? ''
  return project && path ? `${project}|${path}` : ''
}

/** Loads what was hidden in the scene now open (call when the scene or project changes). */
export function syncHiddenScope(): void {
  const scope = currentScope()
  if (scope === hiddenStore.getState().scope) return
  const saved = scope ? readAll()[scope] : undefined
  hiddenStore.setState({ scope, ids: saved?.length ? new Set(saved) : EMPTY })
}

/** Ids hidden in the editor in the open scene. */
export function editorHidden(): ReadonlySet<string> {
  return hiddenStore.getState().ids
}

export function isHiddenInEditor(id: string): boolean {
  return hiddenStore.getState().ids.has(id)
}

/** Hides or shows objects in the editor only. */
export function setHiddenInEditor(ids: readonly string[], hidden: boolean): void {
  syncHiddenScope()
  const { scope, ids: before } = hiddenStore.getState()
  const next = new Set(before)
  for (const id of ids) {
    if (hidden) next.add(id)
    else next.delete(id)
  }
  hiddenStore.setState({ ids: next })
  if (scope) writeScope(scope, next)
}

/** H: hides the selection, or shows it when all of it is hidden already. */
export function toggleHiddenInEditor(ids: readonly string[]): void {
  if (!ids.length) return
  const hidden = editorHidden()
  setHiddenInEditor(ids, !ids.every((id) => hidden.has(id)))
}

/** Shows everything hidden in the editor in this scene. */
export function showAllInEditor(): void {
  setHiddenInEditor([...editorHidden()], false)
}

/** Keeps the store on the scene that is open. */
export function startHiddenTracking(): () => void {
  syncHiddenScope()
  const offScene = sceneStore.subscribe((s, p) => {
    if (s.path !== p.path) syncHiddenScope()
  })
  const offProject = projectStore.subscribe((s, p) => {
    if (s.project !== p.project) syncHiddenScope()
  })
  return () => {
    offScene()
    offProject()
  }
}
