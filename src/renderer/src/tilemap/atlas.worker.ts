/** Builds the built-in tile atlases off the editor's main thread (tilemap/atlas-maker.ts). */
import { ATLAS_VERSION, builtinAtlas } from '@shared/tilemap/art/atlas'
import { atlasToData } from '@shared/tilemap/art/atlas-data'
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'

self.onmessage = (event: MessageEvent<{ id: number; look: TilemapLook; view: TilemapView }>) => {
  const { id, look, view } = event.data
  try {
    const data = atlasToData(builtinAtlas(look, view), ATLAS_VERSION)
    ;(self as unknown as Worker).postMessage({ id, data }, [data.pixels, data.normals])
  } catch (error) {
    ;(self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
