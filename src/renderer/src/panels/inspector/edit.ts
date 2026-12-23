/**
 * Inspector editing plumbing: narrow selection subscriptions and helpers that
 * route every edit through the scene store as one undo step (commit) or one
 * gesture (scrub / drag: live updates, one undo step at the end).
 *
 * Ids can also name parts of a reusable object's own file (world/originals.ts):
 * the same cards then change the original.
 */
import { useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Entity, SceneDoc } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'
import type { EntityPatch } from '@shared/scene-ops'
import { sceneStore, useSceneStore } from '@/store/scene'
import type { SceneState } from '@/store/scene'
import { commitOriginal, draftOriginal, dropDraft, isOriginalId, originalEntity, parseOriginalId, useOriginals } from '@/world/originals'
import { getTreeIndex } from '../hierarchy/tree-model'

export function entityById(doc: SceneDoc | null, id: string): Entity | undefined {
  return (doc ? getTreeIndex(doc.entities).byId.get(id) : undefined) ?? (isOriginalId(id) ? originalEntity(id) : undefined)
}

/**
 * Subscribes to one slice of each selected entity. `pick` must return a value
 * that keeps its identity while unchanged (e.g. `e.transform.position`,
 * `e.components.mesh`), so unrelated edits do not re-render the caller.
 */
export function useEntitySlice<T>(ids: readonly string[], pick: (entity: Entity) => T): T[] {
  const pickRef = useRef(pick)
  pickRef.current = pick
  useOriginals((s) => (isOriginalId(ids[0]) ? s.version : 0))
  return useSceneStore(
    useShallow((state: SceneState) => {
      const out: T[] = []
      for (const id of ids) {
        const entity = entityById(state.doc, id)
        if (entity) out.push(pickRef.current(entity))
      }
      return out
    }),
  )
}

/** "Cube" for one entity, "3 entities" for several. */
export function describeEntities(ids: readonly string[]): string {
  if (ids.length === 1) return entityById(sceneStore.getState().doc, ids[0]!)?.name ?? 'object'
  return `${ids.length} objects`
}

export type EntityUpdater = (entity: Entity) => EntityPatch | null

export function applyToEntities(doc: SceneDoc, ids: readonly string[], update: EntityUpdater): SceneDoc {
  let next = doc
  for (const id of ids) {
    const entity = entityById(next, id)
    if (!entity) continue
    const patch = update(entity)
    if (patch) next = updateEntity(next, id, patch)
  }
  return next
}

/** One undo step. `label` is computed lazily so it uses current names. */
export function commitEntities(label: string | (() => string), ids: readonly string[], update: EntityUpdater) {
  const text = typeof label === 'function' ? label() : label
  const original = parseOriginalId(ids[0] ?? '')
  if (original) return commitOriginal(original.file, text, (doc) => applyToEntities(doc, ids, update))
  sceneStore.getState().commit(text, (doc) => applyToEntities(doc, ids, update))
}

export function commitScene(label: string, update: (doc: SceneDoc) => SceneDoc) {
  sceneStore.getState().commit(label, update)
}

/**
 * A continuous edit (scrub, slider or color drag). `live` may also be called
 * without `begin` (e.g. a stray change); it then commits immediately.
 */
export interface Gesture<V> {
  begin(): void
  live(value: V): void
  end(value: V): void
  commit(value: V): void
}

export function makeGesture<V>(options: {
  /** What it changes: needed where parts of a reusable object's file can be meant (world/originals.ts). */
  ids?: readonly string[]
  label: () => string
  apply: (doc: SceneDoc, value: V) => SceneDoc
}): Gesture<V> {
  const original = parseOriginalId(options.ids?.[0] ?? '')
  if (original) return originalGesture(original.file, options)
  const store = sceneStore
  return {
    begin() {
      store.getState().beginGesture()
    },
    live(value) {
      const state = store.getState()
      if (!state.gestureBase) {
        state.commit(options.label(), (doc) => options.apply(doc, value))
        return
      }
      state.updateGesture((doc) => options.apply(doc, value))
    },
    end(value) {
      const state = store.getState()
      if (!state.gestureBase) return
      state.updateGesture((doc) => options.apply(doc, value))
      const after = store.getState()
      // A scrub that ends where it started (or is cancelled with Escape) leaves no undo step.
      if (after.gestureBase && sameContent(after.gestureBase, after.doc)) after.cancelGesture()
      else after.endGesture(options.label())
    },
    commit(value) {
      store.getState().commit(options.label(), (doc) => options.apply(doc, value))
    },
  }
}

/** The same for a reusable object's own file: a draft while it goes on, the file written at its end. */
function originalGesture<V>(file: string, options: { label: () => string; apply: (doc: SceneDoc, value: V) => SceneDoc }): Gesture<V> {
  let start: string | null = null
  const text = () => JSON.stringify(useOriginals.getState().drafts[file]?.entities ?? null)
  return {
    begin() {
      draftOriginal(file, (doc) => doc)
      start = text()
    },
    live(value) {
      if (start === null) return commitOriginal(file, options.label(), (doc) => options.apply(doc, value))
      draftOriginal(file, (doc) => options.apply(doc, value))
    },
    end(value) {
      if (start === null) return
      const before = start
      start = null
      draftOriginal(file, (doc) => options.apply(doc, value))
      if (text() === before) dropDraft(file)
      else commitOriginal(file, options.label(), (doc) => doc)
    },
    commit(value) {
      commitOriginal(file, options.label(), (doc) => options.apply(doc, value))
    },
  }
}

function sameContent(a: SceneDoc, b: SceneDoc | null): boolean {
  if (!b) return false
  if (a === b) return true
  // 2D layers live beside the entities (shared/layers2d).
  if (a.layers !== b.layers && JSON.stringify(a.layers) !== JSON.stringify(b.layers)) return false
  if (a.name !== b.name || a.environment !== b.environment) {
    return a.name === b.name && JSON.stringify(a.environment) === JSON.stringify(b.environment) && sameEntities(a, b)
  }
  return sameEntities(a, b)
}

function sameEntities(a: SceneDoc, b: SceneDoc): boolean {
  if (a.entities === b.entities) return true
  if (a.entities.length !== b.entities.length) return false
  for (let i = 0; i < a.entities.length; i++) {
    const x = a.entities[i]!
    const y = b.entities[i]!
    if (x === y) continue
    if (JSON.stringify(x) !== JSON.stringify(y)) return false
  }
  return true
}

export function clampNumber(value: number, min: number | undefined, max: number | undefined): number {
  if (!Number.isFinite(value)) return min ?? 0
  let out = value
  if (min !== undefined && out < min) out = min
  if (max !== undefined && out > max) out = max
  return out
}
