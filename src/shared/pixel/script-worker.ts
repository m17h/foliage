/**
 * Entry of the paint-script worker (bundled by the main process into
 * `runtime.js` of the sandbox page). The page creates a dedicated worker
 * whose first line loads this file and whose rest is the wrapped script
 * (`wrapScript`), then posts the input. This file:
 *
 * 1. removes what a drawing program has no use for from the worker scope
 *    (network, storage, nested workers, messaging), on top of the CSP and
 *    the session's request blocking that already forbid them,
 * 2. on the input message, builds the API, runs the script and posts the
 *    output (cels as bytes) or the error with its stack.
 */
import { createPaintApi, type PaintInput } from './script-runtime'

declare const self: {
  __paintMain?: (api: Record<string, unknown>) => unknown
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(message: unknown, transfer?: unknown[]): void
} & Record<string, unknown>

const BLOCKED = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'indexedDB', 'caches',
  'BroadcastChannel', 'Worker', 'SharedWorker', 'MessageChannel', 'importScripts', 'Request', 'Response',
  'FileReader', 'FileReaderSync', 'createImageBitmap', 'OffscreenCanvas', 'WebAssembly', 'navigator',
  'setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'Atomics', 'SharedArrayBuffer',
]

function block(name: string): void {
  try {
    Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false })
  } catch {
    try {
      delete self[name]
    } catch {
      // Not removable; the CSP and the session still block its effects.
    }
  }
}

const post = self.postMessage.bind(self)
// Captured before the script can touch them.
const onmessageSetter = (handler: (event: { data: unknown }) => void) => {
  self.onmessage = handler
}

// The page loads this file with importScripts as the worker's first line, so blocking it here
// still lets the rest of the worker's own script (the paint script) run.
for (const name of BLOCKED) block(name)

let started = false
onmessageSetter((event) => {
  if (started) return
  started = true
  const input = event.data as PaintInput
  try {
    if (typeof self.__paintMain !== 'function') throw new Error('The script did not load.')
    const { api, collect } = createPaintApi(input)
    self.__paintMain(api)
    const output = collect()
    post({ ok: true, output }, output.cels.map((c) => c.data.buffer))
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err))
    post({ ok: false, error: error.message || String(err), name: error.name, stack: String(error.stack ?? '') })
  }
})
