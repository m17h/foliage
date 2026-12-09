/**
 * Pure operations on the layers of a 2D scene. The editor commits them as
 * undoable steps; agents get the same results by editing the scene file.
 * Every operation that changes layers writes them out (an old scene's
 * implicit layer becomes an explicit "World" layer first).
 */
import { groundOf } from './shadows'
import type { Entity, SceneDoc } from '../scene'
import { DEFAULT_LAYER_ID, defaultLayer, defaultLight2d, implicitLayers, type Layer2D } from './format'

type Doc = Pick<SceneDoc, 'mode' | 'entities'> & { layers?: Layer2D[]; environment?: SceneDoc['environment'] }

/** three's light units (pi shows a matte surface as drawn); 2D light units are 1 = as drawn. */
export const THREE_LIGHT_UNITS = Math.PI

/** The scene's light values are in 2D units (1 = the art as drawn): its environment has `light2d`. */
export function uses2dLightUnits(doc: Pick<Doc, 'environment'>): boolean {
  return !!doc.environment?.light2d
}

/**
 * Moves a scene's light values to 2D units (1 = as drawn): the fill light
 * and every light are divided by pi and `environment.light2d` marks it.
 * The picture does not change (the compositor reads unmarked scenes in
 * three's units, and draws three's own lighting of marked scenes in them).
 * Done when 2D light first comes on; unchanged if already in 2D units.
 */
export function use2dLightUnits<T extends Doc>(doc: T): T {
  if (!doc.environment || uses2dLightUnits(doc)) return doc
  const k = 1 / THREE_LIGHT_UNITS
  const round = (v: number) => Math.round(v * k * 1000) / 1000
  return {
    ...doc,
    environment: { ...doc.environment, ambientIntensity: round(doc.environment.ambientIntensity), light2d: defaultLight2d() },
    entities: doc.entities.map((e) => {
      const light = e.components.light
      return light ? { ...e, components: { ...e.components, light: { ...light, intensity: round(light.intensity) } } } : e
    }),
  }
}

/** Light coming on in a layer moves the scene to 2D light units first. */
function lightUnitsFor<T extends Doc>(doc: T, layers: readonly Layer2D[]): T {
  return layers.some((l) => l.light) ? use2dLightUnits(doc) : doc
}

/** The scene draws through layers (a 2D scene that lists them). */
export function isLayered(doc: Pick<Doc, 'mode' | 'layers'> | null | undefined): boolean {
  return !!doc && doc.mode === '2d' && Array.isArray(doc.layers)
}

/** The scene's layers, or the implicit one of a scene without them. */
export function sceneLayers(doc: Pick<Doc, 'layers'> | null | undefined): Layer2D[] {
  return doc?.layers ?? implicitLayers()
}

/** Where objects without a layer of their own go: "world" when the scene has it, else the first layer. */
export function defaultLayerId(layers: readonly Pick<Layer2D, 'id'>[]): string {
  return layers.some((l) => l.id === DEFAULT_LAYER_ID) ? DEFAULT_LAYER_ID : (layers[0]?.id ?? DEFAULT_LAYER_ID)
}

/** Layer id of every entity (own `layer`, else the parent's, else the default). Unknown ids fall back to the default. */
export function entityLayers(doc: Pick<Doc, 'entities' | 'layers'>): Map<string, string> {
  const layers = sceneLayers(doc)
  const known = new Set(layers.map((l) => l.id))
  const fallback = defaultLayerId(layers)
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const out = new Map<string, string>()
  const resolve = (entity: Entity, depth: number): string => {
    const cached = out.get(entity.id)
    if (cached) return cached
    let id: string
    if (entity.layer && known.has(entity.layer)) id = entity.layer
    else if (entity.parent && depth < 64) {
      const parent = byId.get(entity.parent)
      id = parent ? resolve(parent, depth + 1) : fallback
    } else id = fallback
    out.set(entity.id, id)
    return id
  }
  for (const entity of doc.entities) resolve(entity, 0)
  return out
}

/** A problem with the scene's layers the AI must hear about, or null. */
export function checkLayers(doc: Doc): string | null {
  const layers = doc.layers
  if (!layers) {
    const stray = doc.entities.find((e) => e.layer && e.layer !== DEFAULT_LAYER_ID)
    return stray ? `Entity "${stray.id}" is in layer "${stray.layer}", but the scene has no "layers" list. Add "layers" (see engine_reference "layers") or remove the entity's "layer".` : null
  }
  const ids = new Set<string>()
  for (const layer of layers) {
    if (ids.has(layer.id)) return `Two layers have the id "${layer.id}"; layer ids must be unique.`
    ids.add(layer.id)
  }
  for (const entity of doc.entities) {
    if (entity.layer && !ids.has(entity.layer)) {
      return `Entity "${entity.id}" is in layer "${entity.layer}", which the scene does not have (its layers: ${[...ids].join(', ') || 'none'}).`
    }
  }
  return null
}

/** The doc with explicit layers (an old scene gets its implicit "World" layer written out). */
export function withLayers<T extends Doc>(doc: T): T & { layers: Layer2D[] } {
  if (doc.layers) return doc as T & { layers: Layer2D[] }
  return { ...doc, layers: implicitLayers() }
}

/** A layer id from a name that no layer uses yet. */
export function uniqueLayerId(layers: readonly Pick<Layer2D, 'id'>[], name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'layer'
  const taken = new Set(layers.map((l) => l.id))
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
}

/** A layer name no layer uses yet ("Layer 2"). */
export function uniqueLayerName(layers: readonly Pick<Layer2D, 'name'>[], name: string): string {
  const taken = new Set(layers.map((l) => l.name))
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
}

/** Adds a layer just in front of `aboveId` (or at the front). Returns the doc and the new layer's id. */
export function addLayer<T extends Doc>(doc: T, fields: Partial<Layer2D> & { name: string }, aboveId?: string | null): { doc: T & { layers: Layer2D[] }; id: string } {
  const current = withLayers(doc)
  const id = fields.id && !current.layers.some((l) => l.id === fields.id) ? fields.id : uniqueLayerId(current.layers, fields.name)
  const layer = defaultLayer({ ...fields, id })
  const layers = [...current.layers]
  const at = aboveId ? layers.findIndex((l) => l.id === aboveId) : -1
  if (at >= 0) layers.splice(at + 1, 0, layer)
  else layers.push(layer)
  return { doc: lightUnitsFor({ ...current, layers }, layers), id }
}

/** Changes a layer's fields. */
export function updateLayer<T extends Doc>(doc: T, id: string, patch: Partial<Omit<Layer2D, 'id'>>): T & { layers: Layer2D[] } {
  const current = withLayers(doc)
  const layers = current.layers.map((l) => (l.id === id ? { ...l, ...patch } : l))
  return lightUnitsFor({ ...current, layers }, patch.light ? layers : [])
}

/** Moves a layer to `index` in back-to-front order. */
export function moveLayer<T extends Doc>(doc: T, id: string, index: number): T & { layers: Layer2D[] } {
  const current = withLayers(doc)
  const from = current.layers.findIndex((l) => l.id === id)
  if (from < 0) return current
  const layers = [...current.layers]
  const [layer] = layers.splice(from, 1)
  layers.splice(Math.max(0, Math.min(layers.length, index)), 0, layer!)
  return { ...current, layers }
}

/**
 * Removes a layer. Its objects (those placed in it, not those inheriting
 * from a parent) move to `moveTo`, by default the layer below it (or above
 * when it was the backmost). The last layer cannot be removed.
 */
export function removeLayer<T extends Doc>(doc: T, id: string, moveTo?: string): T & { layers: Layer2D[] } {
  const current = withLayers(doc)
  const index = current.layers.findIndex((l) => l.id === id)
  if (index < 0 || current.layers.length <= 1) return current
  const layers = current.layers.filter((l) => l.id !== id)
  const target = moveTo && layers.some((l) => l.id === moveTo) ? moveTo : (current.layers[index - 1] ?? current.layers[index + 1])!.id
  const fallback = defaultLayerId(layers)
  const resolved = entityLayers(current)
  const entities = current.entities.map((e) => {
    const own = e.layer === id
    // Objects that were in the removed layer by default (no layer of their own, root): keep them where they were drawn.
    const implicit = !e.layer && !e.parent && resolved.get(e.id) === id && target !== fallback
    if (!own && !implicit) return e
    const next = { ...e }
    if (target === fallback) delete next.layer
    else next.layer = target
    return next
  })
  return { ...current, layers, entities }
}

/**
 * Puts objects in a layer. Their children follow (they inherit unless they
 * have a layer of their own). Objects already there by inheritance keep
 * their file unchanged.
 */
export function setEntitiesLayer<T extends Doc>(doc: T, ids: readonly string[], layerId: string): T & { layers: Layer2D[] } {
  const current = withLayers(doc)
  if (!current.layers.some((l) => l.id === layerId)) return current
  const wanted = new Set(ids)
  const resolved = entityLayers(current)
  const fallback = defaultLayerId(current.layers)
  let changed = false
  const entities = current.entities.map((e) => {
    if (!wanted.has(e.id)) return e
    if (resolved.get(e.id) === layerId && (e.layer === layerId || (!e.layer && !e.parent))) return e
    changed = true
    const next = { ...e }
    // Root objects in the default layer stay without a field (diff-friendly); everything else says where it is.
    if (layerId === fallback && !e.parent) delete next.layer
    else next.layer = layerId
    return next
  })
  return changed ? { ...current, entities } : current
}

/** Where parallax is measured from: the scene camera's starting position (first camera), else the origin. */
export function parallaxOrigin(doc: Pick<SceneDoc, 'entities'>): [number, number] {
  const camera = doc.entities.find((e) => e.enabled !== false && e.components.camera)
  if (!camera) return [0, 0]
  // Cameras are usually root objects; a nested camera's start is approximated by summing parent offsets.
  let x = camera.transform.position[0]
  let y = camera.transform.position[1]
  let parentId = camera.parent
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  for (let guard = 0; parentId && guard < 64; guard++) {
    const parent = byId.get(parentId)
    if (!parent) break
    x += parent.transform.position[0]
    y += parent.transform.position[1]
    parentId = parent.parent
  }
  return [x, y]
}

/** What the 2D layer compositor needs from a scene: its layers (when layered), the parallax origin and the pixel-art scale. */
export function layerSceneInfo(
  doc: Pick<SceneDoc, 'mode' | 'entities'> & { layers?: Layer2D[]; gravity?: SceneDoc['gravity']; sort2d?: SceneDoc['sort2d'] },
): { layers: Layer2D[] | undefined; origin: [number, number]; pixelsPerUnit: number; ground: 'side' | 'top' } {
  const camera = doc.entities.find((e) => e.enabled !== false && e.components.camera)?.components.camera
  const pixelsPerUnit = camera?.projection === 'orthographic' && camera.pixelPerfect ? camera.pixelsPerUnit : 0
  return { layers: isLayered(doc) ? doc.layers : undefined, origin: parallaxOrigin(doc), pixelsPerUnit, ground: groundOf(doc) }
}

/**
 * The layer weather (rain, snow, falling leaves) belongs in: the front-most
 * layer that draws its objects as they are (normal mixing, fully opaque, no
 * fill of its own), so washes and mist in front of it never fade or recolor
 * the weather; the front-most layer when none does.
 */
export function weatherLayerId(layers: readonly Layer2D[]): string | undefined {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!
    if (l.visible && l.mix === 'normal' && l.opacity >= 0.999 && !l.fill) return l.id
  }
  return layers[layers.length - 1]?.id
}
