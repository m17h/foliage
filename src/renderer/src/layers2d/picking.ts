/**
 * Hidden and locked layers cannot be picked in the viewport (clicks and
 * marquee pass through them to what is below). The Objects panel still
 * selects their objects. Picking and outlines follow where objects are
 * drawn when Depth preview is on (shiftToDrawn). The rules are the
 * runtime's (render/layers2d/shift.ts), shared with the paused game.
 */
import type { Camera, Object3D } from 'three'
import { layersView } from './bridge'
import { isLayered } from '@shared/layers2d/ops'
import type { SceneDoc } from '@shared/scene'
import { layerPickTest, shiftToDrawn as shiftToDrawnBy } from '@runtime/render/layers2d/shift'

/** A test for meshes that may be picked, or null when every layer may be. */
export function layerPickFilter(doc: SceneDoc | null | undefined): ((object: Object3D) => boolean) | null {
  if (!doc || !isLayered(doc) || !doc.layers) return null
  return layerPickTest(doc.layers)
}

/**
 * With Depth preview on, objects are drawn moved by their layer's parallax.
 * This moves their world matrices to where they are drawn (so picking,
 * marquee and outlines follow the picture) and returns the undo; nothing
 * moves when the view shows no parallax.
 */
export function shiftToDrawn(root: Object3D, camera: Camera): () => void {
  return shiftToDrawnBy(root, camera, layersView()?.look.flat2d)
}
