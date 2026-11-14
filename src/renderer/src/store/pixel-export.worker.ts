/// <reference lib="webworker" />
/**
 * Builds pixel document exports (sheet PNG, normal map, sprite sheet JSON)
 * off the editor's main thread. One request in, one result out; the PNG
 * bytes are transferred, not copied.
 */
import { buildExport } from '@shared/pixel/compose'
import type { PixelDoc } from '@shared/pixel/format'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = (event: MessageEvent<{ id: number; doc: PixelDoc; path: string }>) => {
  const { id, doc, path } = event.data
  try {
    const files = buildExport(doc, path)
    const transfer = [files.image.bytes.buffer, ...(files.normal ? [files.normal.bytes.buffer] : [])] as ArrayBuffer[]
    self.postMessage({ id, ok: true, files }, transfer)
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
