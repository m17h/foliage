/** The editor's way-out check off the main thread (check.ts). */
import { checkWayOut, rapierReady } from './check'
import type { WayReply, WayRequest } from './protocol'

// Rapier times its steps with `window.performance` where it finds a window: a worker has `performance` on itself.
const scope = globalThis as unknown as { window?: unknown }
scope.window ??= globalThis

self.onmessage = async (event: MessageEvent<WayRequest>) => {
  const { id, scene } = event.data
  const started = performance.now()
  try {
    await rapierReady()
    const result = checkWayOut(scene)
    const reply: WayReply = { id, result, ms: performance.now() - started }
    self.postMessage(reply)
  } catch (error) {
    const reply: WayReply = { id, result: null, error: error instanceof Error ? error.message : String(error), ms: performance.now() - started }
    self.postMessage(reply)
  }
}
