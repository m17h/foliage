/// <reference lib="webworker" />
/**
 * Terrain work off the editor's main thread: generating a starting point
 * (seconds for large terrains, with progress), compressing changed tiles
 * for saving, and base64 for the file bridge. Results are transferred, not
 * copied. A job is cancelled by terminating the worker (see worker-client.ts).
 */
import { generateTerrain, type GenerateOptions } from '@shared/terrain/generate'
import { wrapTile, type TilePayload } from '@shared/terrain/tiles'
import { bytesToBase64 } from '@shared/pixel/base64'

declare const self: DedicatedWorkerGlobalScope

export type TerrainWorkerRequest =
  | { id: number; type: 'generate'; options: GenerateOptions }
  | { id: number; type: 'encode'; tiles: TilePayload[] }
  | { id: number; type: 'base64'; bytes: Uint8Array[] }

self.onmessage = (event: MessageEvent<TerrainWorkerRequest>) => {
  const request = event.data
  const { id } = request
  try {
    if (request.type === 'generate') {
      let last = -1
      const { doc, data } = generateTerrain(request.options, (fraction, stage) => {
        // A few dozen updates are plenty for a progress bar.
        if (fraction - last < 0.01 && fraction < 1) return
        last = fraction
        self.postMessage({ id, type: 'progress', fraction, stage })
      })
      const result = { doc, heights: data.heights, paint: data.paint, cover: data.cover, objects: [...data.objects] }
      self.postMessage({ id, type: 'done', result }, [data.heights.buffer, data.paint.buffer, data.cover.buffer] as ArrayBuffer[])
    } else if (request.type === 'encode') {
      const files = request.tiles.map((t) => wrapTile(t))
      self.postMessage({ id, type: 'done', result: files }, files.map((f) => f.buffer) as ArrayBuffer[])
    } else {
      self.postMessage({ id, type: 'done', result: request.bytes.map((b) => bytesToBase64(b)) })
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
