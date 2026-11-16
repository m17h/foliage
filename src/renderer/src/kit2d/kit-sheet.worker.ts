/** Builds 2D kit sheets off the editor's main thread (kit2d/sheet-maker.ts). */
import { kitItemFor, parseKitSprite } from '@shared/kit2d/catalog'
import { buildKitSheet } from '@shared/kit2d/item'
import { toSheetData } from '@shared/kit2d/sheet-cache'

self.onmessage = (event: MessageEvent<{ id: number; value: string }>) => {
  const { id, value } = event.data
  try {
    const ref = parseKitSprite(value)
    const def = ref ? kitItemFor(ref) : null
    if (!ref || !def) throw new Error(`"${value}" is not a 2D kit sprite`)
    const data = toSheetData(buildKitSheet(def, ref.look, ref.view))
    ;(self as unknown as Worker).postMessage({ id, data }, [data.image, data.normal])
  } catch (error) {
    ;(self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
