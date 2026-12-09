/**
 * Edits of 2D shadows (layers2d/shadows.ts), pure: the editor commits them
 * and the AI writes the same fields.
 */
import type { SceneDoc } from '../scene'
import { use2dLightUnits, withLayers } from './ops'
import { defaultShadows2d, OCCLUDER_SHAPES, SpriteOccluderSchema, type OccluderShape, type Shadows2D, type SpriteOccluder } from './shadows'
import { defaultLight2d } from './format'

/**
 * The scene with its shadows changed (`on`, `softness`, `quality`). Shadows
 * need the layer compositor and 2D light units, so the scene gets layers and
 * moves to 2D units first (the picture does not change).
 */
export function setSceneShadows(doc: SceneDoc, patch: Partial<Shadows2D>): SceneDoc {
  const ready = use2dLightUnits(withLayers(doc))
  const light2d = ready.environment.light2d ?? defaultLight2d()
  const shadows = { ...(light2d.shadows ?? defaultShadows2d()), ...patch }
  return { ...ready, environment: { ...ready.environment, light2d: { ...light2d, shadows } } }
}

/** Light falls on a layer that moves with the world (where shadows fall). */
export function shadowsCanShow(doc: Pick<SceneDoc, 'layers'>): boolean {
  return !!doc.layers?.some((l) => l.light && l.visible && Math.abs(l.parallax[0] - 1) < 0.02 && Math.abs(l.parallax[1] - 1) < 0.02)
}

/**
 * Something in the scene can block light: a sprite marked `occluder`, or a tile map whose walls block light
 * (`mapBlocks` says for a map file; null when it is not known yet, which counts as blocking).
 */
export function sceneBlocksLight(doc: Pick<SceneDoc, 'entities'>, mapBlocks: (file: string) => boolean | null): boolean {
  for (const e of doc.entities) {
    if (e.components.sprite?.occluder) return true
    const file = e.components.tilemap?.file
    if (file && mapBlocks(file) !== false) return true
  }
  return false
}

/** How a sprite blocks light by default: seen from above a box at its base (what stands on the ground), side view its whole shape. */
export function defaultOccluder(ground: 'side' | 'top', shape?: OccluderShape): SpriteOccluder {
  return SpriteOccluderSchema.parse({ shape: shape ?? (ground === 'top' ? 'box' : 'art') })
}

export const OCCLUDER_LABELS: Record<OccluderShape, string> = { art: 'Its whole shape', box: 'A box at its base' }

export { OCCLUDER_SHAPES }
