/**
 * Picking and outlines in 2D scenes with layers, shared by the editor's
 * viewport (renderer/layers2d/picking.ts) and the paused game (edit/pick.ts):
 * hidden and locked layers are clicked through, and objects are found where
 * they are drawn (their layer's parallax moves them on screen).
 */
import type { Camera, Object3D } from 'three'
import { defaultLayerId } from '@shared/layers2d/ops'
import type { Layer2D } from '@shared/layers2d/format'
import type { Flat2DRenderer } from './compositor'

/** A test for meshes that may be picked given the scene's layers, or null when every layer may be (hidden and locked ones may not). */
export function layerPickTest(layers: readonly Pick<Layer2D, 'id' | 'visible' | 'locked'>[] | null | undefined): ((object: Object3D) => boolean) | null {
  if (!layers?.length) return null
  const blocked = new Set(layers.filter((l) => !l.visible || l.locked).map((l) => l.id))
  if (!blocked.size) return null
  const fallback = defaultLayerId(layers)
  return (object) => {
    for (let o: Object3D | null = object; o; o = o.parent) {
      const id = o.userData.layer2d
      if (typeof id === 'string') return !blocked.has(id)
    }
    return !blocked.has(fallback)
  }
}

/**
 * Objects of a 2D scene with layers are drawn moved by their layer's
 * parallax. This moves their world matrices to where they are drawn (so
 * picking, marquee and outlines follow the picture) and returns the undo;
 * nothing moves when the view shows no parallax (`flat2d` inactive, or the
 * editor's Depth preview off). Matrices are not recomputed in between (the
 * scene's automatic update is off until undone).
 */
export function shiftToDrawn(root: Object3D, camera: Camera, flat2d: Flat2DRenderer | null | undefined): () => void {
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
