/**
 * The editor builds 2D kit sheets in a worker of its own (kit-sheet.worker.ts),
 * so placing a character never stalls the viewport. The shared kit asks for
 * them through its sheet cache (setKitSheetMaker); where the worker cannot
 * start, the kit builds them itself in short slices.
 */
import { setKitSheetMaker, type KitSheetData } from '@shared/kit2d/sheet-cache'

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { resolve(d: KitSheetData): void; reject(e: Error): void }>()

function start(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./kit-sheet.worker.ts', import.meta.url), { type: 'module', name: 'kit2d-sheets' })
  } catch {
    return null
  }
  worker.onmessage = (event: MessageEvent<{ id: number; data?: KitSheetData; error?: string }>) => {
    const job = waiting.get(event.data.id)
    if (!job) return
    waiting.delete(event.data.id)
    if (event.data.data) job.resolve(event.data.data)
    else job.reject(new Error(event.data.error ?? 'nothing built'))
  }
  worker.onerror = () => {
    for (const job of waiting.values()) job.reject(new Error('the 2D kit worker stopped'))
    waiting.clear()
    worker?.terminate()
    worker = null
    setKitSheetMaker(null)
  }
  return worker
}

let installed = false

export function installKitSheetMaker(): void {
  if (installed) return
  installed = true
  setKitSheetMaker((value, palette) => {
    const w = start()
    if (!w) return Promise.reject(new Error('no worker'))
    const id = nextId++
    return new Promise<KitSheetData>((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      w.postMessage({ id, value, palette })
    })
  })
}
