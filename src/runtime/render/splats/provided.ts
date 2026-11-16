/**
 * Splats the editor already decoded, handed to Play when it starts (the
 * `splat-data` host message): Play then shows a big scan at once instead of
 * reading, editing, building the detail levels and packing it again on its
 * own thread. Keyed by file + edits path (SplatSystem.cloudKey). Anything not
 * handed over is decoded by Play itself.
 */
import type { DecodedSplat } from './decode'

const provided = new Map<string, DecodedSplat>()
const waiters = new Map<string, (d: DecodedSplat) => void>()

export function provideSplatData(key: string, data: DecodedSplat): void {
  const waiting = waiters.get(key)
  if (waiting) {
    waiters.delete(key)
    waiting(data)
    return
  }
  provided.set(key, data)
}

/** Takes (and forgets) what was handed over for `key`. */
export function takeProvidedSplat(key: string): DecodedSplat | null {
  const data = provided.get(key) ?? null
  provided.delete(key)
  return data
}

/** Waits up to `ms` for data for `key` to be handed over (null when none came). */
export function waitForProvidedSplat(key: string, ms: number): Promise<DecodedSplat | null> {
  const now = takeProvidedSplat(key)
  if (now || ms <= 0) return Promise.resolve(now)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiters.delete(key)
      resolve(null)
    }, ms)
    waiters.set(key, (d) => {
      clearTimeout(timer)
      resolve(d)
    })
  })
}

/** True when the editor hosts this page (it sends what it has right after "ready"). */
let hosted = false
export function setSplatsHosted(value: boolean): void {
  hosted = value
}
export function splatsHosted(): boolean {
  return hosted
}
