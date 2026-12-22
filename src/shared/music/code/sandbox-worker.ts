/**
 * Entry of the worker that plays an instrument written as code (bundled by the main process into
 * `runtime.js` of the sandbox page, src/main/music/instrument-sandbox.ts). The worker's first line
 * loads this file and holds the instrument's code as a function; the page then posts the job.
 *
 * What an instrument has no use for (network, storage, other workers, timers) leaves the worker's
 * scope before that code runs, on top of the page's CSP and the session that refuses every request.
 */
import { playCode, type CodeJob } from './play'

declare const self: {
  __instrument?: (...globals: unknown[]) => Record<string, unknown>
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(message: unknown, transfer?: unknown[]): void
} & Record<string, unknown>

const BLOCKED = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'indexedDB', 'caches',
  'BroadcastChannel', 'Worker', 'SharedWorker', 'MessageChannel', 'importScripts', 'Request', 'Response',
  'FileReader', 'FileReaderSync', 'createImageBitmap', 'OffscreenCanvas', 'navigator',
  'setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'Atomics', 'SharedArrayBuffer',
]

for (const name of BLOCKED) {
  try {
    Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false })
  } catch {
    // Not removable: the CSP and the session still refuse what it would do.
  }
}

const post = self.postMessage.bind(self)

self.onmessage = (event) => {
  self.onmessage = null
  const { job, limitMs } = event.data as { job: CodeJob; limitMs: number }
  // A drum hit has no pitch; JSON has no word for that.
  for (const note of job.notes) note.midi ??= NaN
  try {
    const { L, R, warnings } = playCode(job, (_code, globals) => {
      if (typeof self.__instrument !== 'function') throw new Error('The instrument did not load.')
      return self.__instrument(...Object.values(globals))
    }, { limitMs })
    post({ ok: true, L, R, warnings }, [L.buffer, R.buffer])
  } catch (error) {
    post({ ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
