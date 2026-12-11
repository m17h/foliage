/**
 * The editor builds the built-in tile atlases in a worker of its own
 * (atlas.worker.ts), so making or opening a map never stalls the viewport.
 * The runtime asks for them through its atlas cache (setAtlasMaker); where
 * the worker cannot start, it builds them itself in a task of its own.
 */
import type { AtlasData } from '@shared/tilemap/art/atlas-data'
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { setAtlasMaker } from '@runtime/tilemap/atlas-cache'
import type { PaletteDoc } from '@shared/kit2d/palette'

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { resolve(d: AtlasData): void; reject(e: Error): void }>()

function start(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module', name: 'tile-atlases' })
  } catch {
    return null
  }
  worker.onmessage = (event: MessageEvent<{ id: number; data?: AtlasData; error?: string }>) => {
    const job = waiting.get(event.data.id)
    if (!job) return
    waiting.delete(event.data.id)
    if (event.data.data) job.resolve(event.data.data)
    else job.reject(new Error(event.data.error ?? 'nothing built'))
  }
  worker.onerror = () => {
    for (const job of waiting.values()) job.reject(new Error('the tile atlas worker stopped'))
    waiting.clear()
    worker?.terminate()
    worker = null
    setAtlasMaker(null)
  }
  return worker
}

let installed = false

export function installAtlasMaker(): void {
  if (installed) return
  installed = true
  setAtlasMaker((look: TilemapLook, view: TilemapView, palette: PaletteDoc | null) => {
    const w = start()
    if (!w) return Promise.reject(new Error('no worker'))
    const id = nextId++
    return new Promise<AtlasData>((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      w.postMessage({ id, look, view, palette })
    })
  })
}
