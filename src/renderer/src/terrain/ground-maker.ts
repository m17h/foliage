/**
 * The editor makes the terrain's ground textures in a worker of its own
 * (ground.worker.ts), so a terrain appearing never stalls the viewport. The
 * runtime asks for them through its ground cache (setGroundPixelMaker);
 * where the worker cannot start, the runtime makes them itself.
 */
import { setGroundPixelMaker } from '@runtime/terrain/ground-cache'
import type { BuiltinGroundMaterial } from '@shared/terrain/format'

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { resolve(p: Uint8Array): void; reject(e: Error): void }>()

function start(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./ground.worker.ts', import.meta.url), { type: 'module', name: 'ground-textures' })
  } catch {
    return null
  }
  worker.onmessage = (event: MessageEvent<{ id: number; pixels?: Uint8Array; error?: string }>) => {
    const job = waiting.get(event.data.id)
    if (!job) return
    waiting.delete(event.data.id)
    if (event.data.pixels) job.resolve(event.data.pixels)
    else job.reject(new Error(event.data.error ?? 'nothing made'))
  }
  worker.onerror = () => {
    // Broken: everything waiting (and after) is made by the runtime itself.
    for (const job of waiting.values()) job.reject(new Error('the ground texture worker stopped'))
    waiting.clear()
    worker?.terminate()
    worker = null
    setGroundPixelMaker(null)
  }
  return worker
}

let installed = false

export function installGroundMaker(): void {
  if (installed) return
  installed = true
  setGroundPixelMaker((material: BuiltinGroundMaterial, size: number) => {
    const w = start()
    if (!w) return Promise.reject(new Error('no worker'))
    const id = nextId++
    return new Promise<Uint8Array>((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      w.postMessage({ id, material, size })
    })
  })
}
