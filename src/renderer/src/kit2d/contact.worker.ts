/// <reference lib="webworker" />
/**
 * Draws one contact sheet of the 2D kit (every item of a look and view) and
 * packs it as PNG, off the editor's main thread: all four take about 20 s.
 */
import { contactSheet, grassBackground } from '@shared/kit2d/contact'
import { itemsForView, kitStill, type KitLookId, type KitView } from '@shared/kit2d/catalog'
import { bytesToBase64 } from '@shared/pixel/base64'
import { encodePng } from '@shared/pixel/png'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = (event: MessageEvent<{ look: KitLookId; view: KitView }>) => {
  const { look, view } = event.data
  try {
    const items = itemsForView(view).map((def) => ({ def, sheet: kitStill({ look, view, id: def.id }) }))
    const image = contactSheet(items, { look, view, background: grassBackground(look === 'rich' ? 32 : 16), width: look === 'rich' ? 1400 : 760, title: `2D kit: ${look} look, ${view === 'top' ? 'top-down' : 'side'} view (ids under each item)` })
    self.postMessage({ png: bytesToBase64(encodePng(image as never)) })
  } catch {
    self.postMessage({ png: null })
  }
}
