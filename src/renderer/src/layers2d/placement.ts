/**
 * New objects go into the active layer (2D scenes with layers). The scene
 * store and the viewport call `intoActiveLayer` in the same undo step that
 * adds objects; children keep inheriting their parent's layer.
 */
import { entityLayers, setEntitiesLayer, THREE_LIGHT_UNITS, updateLayer, uses2dLightUnits } from '@shared/layers2d/ops'
import { LightComponentSchema, type LightComponent, type SceneDoc } from '@shared/scene'

/** The scene being edited (the Layers store says). */
let docSource: () => SceneDoc | null = () => null

export function setDocSource(fn: () => SceneDoc | null): void {
  docSource = fn
}

/** A point or spot light for a 2D view: a soft pool a few units wide, 1.4 in 2D light units (in three's units for scenes not moved to them yet). */
export function light2dPreset(preset: 'point-light' | 'spot-light'): LightComponent {
  const doc = docSource()
  const intensity = doc && !uses2dLightUnits(doc) ? Math.round(1.4 * THREE_LIGHT_UNITS * 100) / 100 : 1.4
  return LightComponentSchema.parse({ kind: preset === 'spot-light' ? 'spot' : 'point', color: '#ffd29a', intensity, range: 6, angle: 50, softness: 0.3 })
}

let source: () => string | null = () => null

/** The Layers store says which layer is active. */
export function setActiveLayerSource(fn: () => string | null): void {
  source = fn
}

export function intoActiveLayer(doc: SceneDoc, ids: readonly string[]): SceneDoc {
  if (doc.mode !== '2d' || !doc.layers) return doc
  const layer = source()
  if (!layer) return doc
  const roots = ids.filter((id) => {
    const entity = doc.entities.find((e) => e.id === id)
    return entity && !entity.parent && !entity.layer
  })
  let next = roots.length ? setEntitiesLayer(doc, roots, layer) : doc
  // A light added where nothing is lit yet lights its layer (otherwise it would seem to do nothing).
  const lights = ids.filter((id) => next.entities.find((e) => e.id === id)?.components.light)
  if (lights.length && next.layers && !next.layers.some((l) => l.light)) {
    const where = entityLayers(next).get(lights[0]!)
    if (where) next = updateLayer(next, where, { light: true })
  }
  return next
}
