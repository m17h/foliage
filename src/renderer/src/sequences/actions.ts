/**
 * Changes to sequences from the editor, each one undo step in the scene's
 * history (shared/sequence/edit.ts does the work): add a Sequence object,
 * add or remove tracks, change keys, drag keys in time (one step per drag),
 * and Key (sequences/controller.ts decides what to key).
 */
import type { Entity, Vec3 } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import { defaultSequence, SEQUENCE_KEY, sequenceOf, type KeyValue, type SequenceComponent } from '@shared/sequence/format'
import { moveKeys, type KeyRef } from '@shared/sequence/edit'
import type { FullValue } from '@shared/sequence/evaluate'
import { sceneStore } from '@/store/scene'
import { applyToEntities, commitEntities, entityById } from '@/panels/inspector/edit'
import { worldViewport } from '@/world/viewport-tools'
import { openSequence, useSequenceView } from './store'

/** The sequence of an object in the open scene (null: none, or not a valid one). */
export function readSequence(id: string | null): SequenceComponent | null {
  if (!id) return null
  const e = entityById(sceneStore.getState().doc, id)
  return e ? sequenceOf(e.components as Record<string, unknown>) : null
}

/** The object's patch for a changed sequence (null: nothing changes). */
function patchFor(e: Entity, change: (seq: SequenceComponent) => SequenceComponent | null) {
  const seq = sequenceOf(e.components as Record<string, unknown>)
  if (!seq) return null
  const next = change(seq)
  return next && next !== seq ? { components: { [SEQUENCE_KEY]: next } as Entity['components'] } : null
}

/** Changes a sequence: one undo step. */
export function editSequence(id: string, label: string, change: (seq: SequenceComponent) => SequenceComponent | null): void {
  commitEntities(label, [id], (e) => patchFor(e, change))
}

/** A key value as written: numbers to a ten-thousandth (what a drag leaves is not 0.30000000004). */
export function keyValue(value: FullValue): KeyValue {
  const r = (n: number) => Math.round(n * 1e4) / 1e4
  if (Array.isArray(value)) return value.map(r) as KeyValue
  if (typeof value === 'number') return r(value)
  return value
}

/**
 * Dragging keys in time: live while the pointer moves, one undo step when
 * it is let go (nothing when it ends where it began).
 */
export function beginKeyDrag(id: string, refs: readonly KeyRef[]): { move(delta: number): KeyRef[]; end(): void; cancel(): void } | null {
  const base = readSequence(id)
  if (!base || !refs.length) return null
  const store = sceneStore.getState()
  store.beginGesture()
  let moved = false
  let last: KeyRef[] = [...refs]
  return {
    move(delta) {
      const result = moveKeys(base, refs, delta)
      last = result.refs
      moved = delta !== 0
      sceneStore.getState().updateGesture((doc) => applyToEntities(doc, [id], () => ({ components: { [SEQUENCE_KEY]: result.seq } as Entity['components'] })))
      return last
    },
    end() {
      if (moved) sceneStore.getState().endGesture(refs.length === 1 ? 'Move a key' : `Move ${refs.length} keys`)
      else sceneStore.getState().cancelGesture()
    },
    cancel() {
      sceneStore.getState().cancelGesture()
    },
  }
}

/** Add › Sequence: a Sequence object (a timeline and the Sequence behavior), opened in the Sequence tab. */
export function addSequenceObject(options: { name?: string } = {}): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const place = worldViewport()?.placePoint() ?? { position: [0, 0, 0] as Vec3 }
  const position: Vec3 = store.doc.mode === '2d' ? [place.position[0], place.position[1], 0] : [place.position[0], place.position[1], place.position[2]]
  const entity = createEntity('empty', {
    name: options.name ?? 'Sequence',
    transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
    components: { [SEQUENCE_KEY]: defaultSequence(), behaviors: { Sequence: {} } } as Entity['components'],
  })
  store.commit('Add sequence', (doc) => addEntity(doc, entity))
  sceneStore.getState().select(entity.id, 'replace')
  openSequence(entity.id)
  return entity.id
}

/** Keys selected in the timeline that still exist. */
export function liveSelection(seq: SequenceComponent | null): KeyRef[] {
  if (!seq) return []
  return useSequenceView.getState().selected.filter((r) => !!seq.tracks[r.track]?.keys[r.key])
}
