/**
 * Hidden and locked layers cannot be picked in the viewport (clicks and
 * marquee pass through them to what is below). The Objects panel still
 * selects their objects. Picking and outlines follow where objects are
 * drawn when Depth preview is on (shiftToDrawn).
 */
import type { Camera, Object3D } from 'three'
import { layersView } from './bridge'
import { defaultLayerId, isLayered } from '@shared/layers2d/ops'
import type { SceneDoc } from '@shared/scene'

/** A test for meshes that may be picked, or null when every layer may be. */
export function layerPickFilter(doc: SceneDoc | null | undefined): ((object: Object3D) => boolean) | null {
  if (!doc || !isLayered(doc) || !doc.layers) return null
  const blocked = new Set(doc.layers.filter((l) => !l.visible || l.locked).map((l) => l.id))
  if (!blocked.size) return null
  const fallback = defaultLayerId(doc.layers)
  return (object) => {
    for (let o: Object3D | null = object; o; o = o.parent) {
      const id = o.userData.layer2d
      if (typeof id === 'string') return !blocked.has(id)
    }
    return !blocked.has(fallback)
  }
}

/**
 * With Depth preview on, objects are drawn moved by their layer's parallax.
 * This moves their world matrices to where they are drawn (so picking,
 * marquee and outlines follow the picture) and returns the undo; nothing
 * moves when the view shows no parallax. Matrices are not recomputed in
 * between (the scene's automatic update is off until undone).
 */
export function shiftToDrawn(root: Object3D, camera: Camera): () => void {
  const flat2d = layersView()?.look.flat2d
  if (!flat2d?.active || !flat2d.previewParallax) return NOTHING
  const layers = flat2d.layers
  if (!layers.length) return NOTHING
  const fallback = defaultLayerId(layers)
  const shifts = new Map<string, [number, number]>()
  for (const layer of layers) {
    const s = flat2d.layerShift(layer.id, camera)
    if (Math.abs(s[0]) > 1e-9 || Math.abs(s[1]) > 1e-9) shifts.set(layer.id, s)
  }
  if (!shifts.size) return NOTHING
  let scene: Object3D = root
  while (scene.parent) scene = scene.parent
  const savedAuto = scene.matrixWorldAutoUpdate
  scene.updateMatrixWorld()
  scene.matrixWorldAutoUpdate = false
  const moved: [Object3D, number, number][] = []
  const visit = (object: Object3D, inherited: string) => {
    const own = object.userData.layer2d
    const layer = typeof own === 'string' ? own : inherited
    const s = shifts.get(layer)
    if (s) {
      object.matrixWorld.elements[12]! += s[0]
      object.matrixWorld.elements[13]! += s[1]
      moved.push([object, s[0], s[1]])
    }
    for (const child of object.children) visit(child, layer)
  }
  visit(root, fallback)
  return () => {
    for (const [object, x, y] of moved) {
      object.matrixWorld.elements[12]! -= x
      object.matrixWorld.elements[13]! -= y
    }
    scene.matrixWorldAutoUpdate = savedAuto
  }
}

const NOTHING = () => {}
