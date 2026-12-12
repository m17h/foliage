/**
 * The shared queue sends at most one job per worker at a time. Give animations
 * their own worker on larger machines and release idle workers after a burst.
 */
import { setKitSheetMaker, type KitSheetData } from '@shared/kit2d/sheet-cache'

interface Slot {
  worker: Worker
  idle?: ReturnType<typeof setTimeout>
}
const slots = new Map<number, Slot>()

function release(lane: number, slot: Slot): void {
  slot.worker.terminate()
  slots.delete(lane)
}

let installed = false

export function installKitSheetMaker(): void {
  if (installed || typeof Worker === 'undefined') return
  installed = true
  setKitSheetMaker((value, palette, lane) => {
    return new Promise<KitSheetData>((resolve, reject) => {
      const slot = slots.get(lane) ?? {
        worker: new Worker(new URL('./kit-sheet.worker.ts', import.meta.url), { type: 'module', name: 'kit2d-sheets' }),
      }
      slots.set(lane, slot)
      clearTimeout(slot.idle)
      const { worker } = slot
      const failed = () => {
        release(lane, slot)
        reject(new Error('The 2D kit worker stopped.'))
      }
      worker.onerror = failed
      worker.onmessageerror = failed
      worker.onmessage = (event: MessageEvent<{ data?: KitSheetData; error?: string }>) => {
        worker.onerror = worker.onmessageerror = worker.onmessage = null
        slot.idle = setTimeout(() => release(lane, slot), 30_000)
        if (event.data.data) resolve(event.data.data)
        else reject(new Error(event.data.error ?? 'No sheet built.'))
      }
      try {
        worker.postMessage({ value, palette })
      } catch {
        failed()
      }
    })
  }, navigator.hardwareConcurrency >= 4)
}
