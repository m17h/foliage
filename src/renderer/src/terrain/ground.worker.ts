/// <reference lib="webworker" />
/**
 * Makes the terrain's built-in ground textures (runtime/terrain/textures.ts)
 * off the editor's main thread; see ground-maker.ts.
 */
import { groundMaterialPixels } from '@runtime/terrain/textures'
import type { BuiltinGroundMaterial } from '@shared/terrain/format'

declare const self: DedicatedWorkerGlobalScope

export interface GroundWorkerRequest {
  id: number
  material: BuiltinGroundMaterial
  size: number
}

self.onmessage = (event: MessageEvent<GroundWorkerRequest>) => {
  const { id, material, size } = event.data
  try {
    // A copy: the worker's own cache keeps its array.
    const pixels = groundMaterialPixels(material, size).slice()
    self.postMessage({ id, pixels }, [pixels.buffer])
  } catch (error) {
    self.postMessage({ id, error: String((error as Error)?.message ?? error) })
  }
}
