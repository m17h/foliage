/**
 * Paths in the editor: which point of a Path is picked (in the view or the
 * inspector), and the edits both make, each one undo step.
 */
import { create } from 'zustand'
import { pathOf, type PathComponent } from '@shared/path/format'
import { insertPathPoint, removePathPoint, PATH_MIN_POINTS } from '@shared/path/edit'
import { findEntity, updateEntity } from '@shared/scene-ops'
import type { SceneDoc } from '@shared/scene'
import { sceneStore } from '@/store/scene'

interface PathPointState {
  /** The Path object whose point is picked, or null. */
  id: string | null
  index: number
  pick(id: string | null, index?: number): void
}

export const pathPointStore = create<PathPointState>((set) => ({
  id: null,
  index: -1,
  pick: (id, index = -1) => set({ id, index: id ? index : -1 }),
}))

/** The scene with one object's path replaced. */
export function withPath(doc: SceneDoc, id: string, path: PathComponent): SceneDoc {
  return updateEntity(doc, id, { components: { path } })
}

export function pathIn(doc: SceneDoc | null, id: string): PathComponent | null {
  const entity = doc ? findEntity(doc, id) : null
  return entity ? pathOf(entity.components as Record<string, unknown>) : null
}

/** The picked point of a selected Path, or null. */
export function pickedPathPoint(): { id: string; index: number } | null {
  const { id, index } = pathPointStore.getState()
  const scene = sceneStore.getState()
  if (!id || index < 0 || !scene.selection.includes(id)) return null
  const path = pathIn(scene.doc, id)
  return path && index < path.points.length ? { id, index } : null
}

/** Removes a point (a path keeps two); false when it cannot. */
export function removePathPointByHand(id: string, index: number): boolean {
  const scene = sceneStore.getState()
  const path = pathIn(scene.doc, id)
  if (!path || path.points.length <= PATH_MIN_POINTS || index < 0 || index >= path.points.length) return false
  scene.commit('Delete path point', (doc) => withPath(doc, id, removePathPoint(path, index)))
  pathPointStore.getState().pick(id, Math.min(index, path.points.length - 2))
  return true
}

/** Adds a point after `index` (between it and the next), or past the end. */
export function addPathPointByHand(id: string, index: number, at: [number, number, number]): void {
  const scene = sceneStore.getState()
  const path = pathIn(scene.doc, id)
  if (!path) return
  scene.commit('Add path point', (doc) => withPath(doc, id, insertPathPoint(path, index, at)))
  pathPointStore.getState().pick(id, index)
}
