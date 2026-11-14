/**
 * What the Layers panel, the inspector and Find do to 2D layers: each is one
 * undoable step through the scene store (gestures for sliders: live while
 * dragging, one step at the end). The pure operations are in
 * shared/layers2d/ops.ts.
 */
import { toast } from '@/components/ui'
import { defaultFill, FILL_LABELS, FILL_MIX, type FillKind, type Layer2D } from '@shared/layers2d/format'
import { addLayer, entityLayers, moveLayer, removeLayer, sceneLayers, setEntitiesLayer, uniqueLayerName, updateLayer, withLayers } from '@shared/layers2d/ops'
import { applyMood2d, mood2dById } from '@shared/layers2d/moods'
import type { SceneDoc } from '@shared/scene'
import { makeGesture, type Gesture } from '@/panels/inspector/edit'
import { sceneStore } from '@/store/scene'
import { activeLayerId, useLayersStore } from './store'

function commit(label: string, update: (doc: SceneDoc) => SceneDoc): void {
  sceneStore.getState().commit(label, update)
}

const nameOf = (doc: SceneDoc | null, id: string) => sceneLayers(doc).find((l) => l.id === id)?.name ?? 'layer'

/** Writes out an old scene's implicit layer (the first change through layers). */
export function useLayers(): void {
  commit('Use layers', (doc) => withLayers(doc))
}

export function addObjectLayer(): string {
  let id = ''
  commit('Add layer', (doc) => {
    const layers = sceneLayers(doc)
    const result = addLayer(doc, { name: uniqueLayerName(layers, 'Layer') }, activeLayerId())
    id = result.id
    return result.doc
  })
  if (id) useLayersStore.getState().setActive(id)
  return id
}

/** A layer with a generated fill (a wash, gradient, mist...), just in front of the active layer. */
export function addFillLayer(kind: FillKind): string {
  let id = ''
  commit(`Add ${FILL_LABELS[kind].toLowerCase()}`, (doc) => {
    const layers = sceneLayers(doc)
    const worldly = kind === 'mist' || kind === 'clouds' || kind === 'shafts'
    const result = addLayer(
      doc,
      {
        name: uniqueLayerName(layers, FILL_LABELS[kind]),
        mix: FILL_MIX[kind],
        opacity: kind === 'color' ? 0.6 : 1,
        parallax: worldly ? [kind === 'clouds' ? 0.4 : 1.1, kind === 'clouds' ? 0.4 : 1.1] : [0, 0],
        drift: kind === 'mist' ? [0.35, 0] : kind === 'clouds' ? [0.2, 0] : [0, 0],
        fill: defaultFill(kind),
      },
      kind === 'gradient' ? null : activeLayerId(),
    )
    id = result.id
    // A sky gradient belongs at the back.
    return kind === 'gradient' ? moveLayer(result.doc, id, 0) : result.doc
  })
  if (id) useLayersStore.getState().setActive(id)
  return id
}

export function deleteLayer(id: string): void {
  const doc = sceneStore.getState().doc
  if (sceneLayers(doc).length <= 1) {
    toast.info('A scene keeps at least one layer.')
    return
  }
  const name = nameOf(doc, id)
  commit(`Delete layer ${name}`, (d) => removeLayer(d, id))
}

export function reorderLayer(id: string, index: number): void {
  commit(`Move layer ${nameOf(sceneStore.getState().doc, id)}`, (doc) => moveLayer(doc, id, index))
}

export function setLayerFields(id: string, patch: Partial<Omit<Layer2D, 'id'>>, label?: string): void {
  const doc = sceneStore.getState().doc
  commit(label ?? `Edit layer ${nameOf(doc, id)}`, (d) => updateLayer(d, id, patch))
}

/** A slider or color drag on one layer field: live while dragging, one undo step. */
export function layerGesture<K extends keyof Layer2D>(id: string, field: K): Gesture<Layer2D[K]> {
  return makeGesture<Layer2D[K]>({
    label: () => `Edit layer ${nameOf(sceneStore.getState().doc, id)}`,
    apply: (doc, value) => updateLayer(doc, id, { [field]: value } as Partial<Layer2D>),
  })
}

/** Moves objects into a layer (their children follow). */
export function moveObjectsToLayer(ids: readonly string[], layerId: string): void {
  if (!ids.length) return
  const doc = sceneStore.getState().doc
  const count = ids.length === 1 ? 'object' : `${ids.length} objects`
  commit(`Move ${count} to ${nameOf(doc, layerId)}`, (d) => setEntitiesLayer(d, ids, layerId))
}

/** Selects the objects of a layer (placed there or inherited). */
export function selectLayerObjects(layerId: string): void {
  const { doc } = sceneStore.getState()
  if (!doc) return
  const map = entityLayers(doc)
  const ids = doc.entities.filter((e) => map.get(e.id) === layerId && (!e.parent || map.get(e.parent) !== layerId)).map((e) => e.id)
  sceneStore.getState().select(ids)
}

export function applyMood(id: string): void {
  const mood = mood2dById(id)
  if (!mood) return
  commit(`Mood: ${mood.label}`, (doc) => applyMood2d(doc, id))
}

/** After objects are made: put them in the active layer (when it is not where they would go anyway). */
export function placeInActiveLayer(doc: SceneDoc, ids: readonly string[]): SceneDoc {
  if (doc.mode !== '2d' || !doc.layers) return doc
  return setEntitiesLayer(doc, ids, activeLayerId())
}
