/**
 * Where draw scripts run (`paint_pictures`): a hidden page in its own process, set up like the paint
 * sandbox of pixel art (../pixel/sandbox.ts has the layers of its isolation). The script has a canvas and the
 * project files it names, handed over from memory; no other files, no network, no Node.
 */
import { app } from 'electron'
import { randomBytes } from 'node:crypto'
import { SANDBOX_HANDED, SANDBOX_ORIGIN, SANDBOX_RUNTIME } from '../pixel/policy'
import { createSandbox } from '../pixel/sandbox'
import type { BundledProgram } from '../music/program-bundle'
import { DRAW_LIMITS, readDrawing, type Drawing } from './draw-policy'

const PAGE = `
"use strict";
window.__draw = async ({ code, files, base, seed, most, side, timeoutMs }) => {
  const given = [];
  for (const { path, address } of files) {
    const response = await fetch(address);
    if (response.ok) given.push({ path, bytes: await response.arrayBuffer() });
  }
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  let worker;
  let timer;
  try {
    return await new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs);
      worker = new Worker(url);
      worker.onmessage = (event) => resolve(event.data && typeof event.data === 'object' ? event.data : { ok: false, error: 'The script gave no picture.' });
      worker.onerror = (event) => { event.preventDefault(); resolve({ ok: false, error: String(event.message || 'Script error'), at: [{ line: event.lineno | 0, column: event.colno | 0 }] }); };
      worker.onmessageerror = () => resolve({ ok: false, error: 'The pictures could not be read.' });
      worker.postMessage({ draw: true, files: given, base, seed, most, side }, given.map((g) => g.bytes));
    });
  } catch (e) {
    return { ok: false, error: String(e) };
  } finally {
    clearTimeout(timer);
    try { worker && worker.terminate(); } catch (e) {}
    URL.revokeObjectURL(url);
  }
};
`

const aside = new Map<string, Uint8Array<ArrayBuffer>>()
const sandbox = createSandbox({
  partition: 'foliage-draw-sandbox',
  pageScript: PAGE,
  runtime: ['pictures', 'draw-worker.ts'],
  handed: (name) => {
    const bytes = aside.get(name) ?? null
    aside.delete(name)
    return bytes
  },
})

let queue: Promise<unknown> = Promise.resolve()
let idle: ReturnType<typeof setTimeout> | undefined

/** Runs one bundled draw script; one at a time. Never throws. */
export function drawPictures(file: string, bundled: BundledProgram, files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, timeoutMs: number, signal?: AbortSignal): Promise<Drawing> {
  const run = queue.then(() => (signal?.aborted ? { ok: false as const, error: 'Stopped.' } : now(file, bundled, files, timeoutMs, signal)))
  queue = run
  return run
}

async function now(file: string, bundled: BundledProgram, files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, timeoutMs: number, signal?: AbortSignal): Promise<Drawing> {
  clearTimeout(idle)
  const names: string[] = []
  let ended: string | null = null
  let watch: ReturnType<typeof setInterval> | undefined
  let hard: ReturnType<typeof setTimeout> | undefined
  const end = (why: string) => {
    ended ??= why
    sandbox.destroy()
  }
  const stop = () => end('Stopped.')
  try {
    const page = await sandbox.contents()
    const given = [...files].map(([path, bytes]) => {
      const name = randomBytes(16).toString('hex')
      aside.set(name, bytes)
      names.push(name)
      return { path, address: `${SANDBOX_ORIGIN}${SANDBOX_HANDED}${name}` }
    })
    const pid = page.getOSProcessId()
    watch = setInterval(() => {
      const used = (app.getAppMetrics().find((m) => m.pid === pid)?.memory.workingSetSize ?? 0) / 1024
      if (used > DRAW_LIMITS.memoryMb) end(`The script used more than ${DRAW_LIMITS.memoryMb} MB of memory and was stopped. Paint fewer or smaller pictures per script.`)
    }, 250)
    signal?.addEventListener('abort', stop, { once: true })
    const code = `importScripts(${JSON.stringify(SANDBOX_RUNTIME)});self.__draw=function(){"use strict";\n${bundled.code}\n;return __foliageProgram}`
    const raw = await new Promise<unknown>((resolve, reject) => {
      page.once('render-process-gone', () => reject(new Error(ended ?? 'The picture sandbox stopped.')))
      hard = setTimeout(() => end(`${file} did not stop at the time limit.`), timeoutMs + 5000)
      page.executeJavaScript(`window.__draw(${JSON.stringify({ code, files: given, base: file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '', seed: 1, most: DRAW_LIMITS.pictures, side: DRAW_LIMITS.side, timeoutMs })})`, false).then(resolve, reject)
    })
    return readDrawing(raw, file, bundled, timeoutMs)
  } catch (error) {
    return { ok: false, error: ended ?? (error instanceof Error ? error.message : String(error)) }
  } finally {
    clearInterval(watch)
    clearTimeout(hard)
    signal?.removeEventListener('abort', stop)
    for (const name of names) aside.delete(name)
    idle = setTimeout(() => sandbox.destroy(), 20_000)
    idle.unref()
  }
}

export function shutdownDrawSandbox(): void {
  clearTimeout(idle)
  sandbox.destroy()
}
