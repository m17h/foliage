/**
 * The isolation rules of the paint-script sandbox, as pure functions so
 * they can be tested without Electron (see policy.test.ts).
 *
 * The sandbox page lives at `https://foliage-paint.invalid/` in its own
 * in-memory session (partition `foliage-paint-sandbox`), whose `https`
 * protocol is handled by us: only the two files below exist, every other
 * request in that session is refused before it reaches any network.
 */

import { base64ToBytes } from '@shared/pixel/base64'
import type { PaintRunResult } from '@shared/pixel/rpc'

export const SCRIPT_LIMITS = {
  defaultTimeoutMs: 5000,
  maxTimeoutMs: 60_000,
  /** Working set of the sandbox process (the worker lives in it). */
  memoryLimitMb: 1024,
  maxSourceLength: 2_000_000,
  maxOutputBytes: 96 * 1024 * 1024,
} as const

export const SANDBOX_PARTITION = 'foliage-paint-sandbox'
export const SANDBOX_ORIGIN = 'https://foliage-paint.invalid'
export const SANDBOX_PAGE = `${SANDBOX_ORIGIN}/index.html`
export const SANDBOX_RUNTIME = `${SANDBOX_ORIGIN}/runtime.js`

/**
 * CSP of the sandbox page and (inherited) of its workers: scripts only from
 * the page's own origin and from blob: URLs it creates; no network
 * (connect-src 'none'), no frames, images, media, fonts, forms or plugins,
 * no eval.
 */
export const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'self' blob:",
  "worker-src blob:",
  "connect-src 'none'",
  "img-src 'none'",
  "media-src 'none'",
  "font-src 'none'",
  "style-src 'none'",
  "frame-src 'none'",
  "child-src blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/** Where the instrument sandbox's page picks up sound that was handed to it (../music/instrument-sandbox.ts): from memory, once, by a name nobody can guess. */
export const SANDBOX_HANDED = '/handed/'
/** The CSP of a sandbox that sound is handed to: its page may read that one address of its own, and nothing else. */
export const SANDBOX_CSP_HANDED = SANDBOX_CSP.replace("connect-src 'none'", `connect-src ${SANDBOX_ORIGIN}${SANDBOX_HANDED}`)
/** The name in the address of something handed over, or null for any other request. */
export function handedName(method: string, raw: string): string | null {
  if (method !== 'GET' || !raw.startsWith(`${SANDBOX_ORIGIN}${SANDBOX_HANDED}`)) return null
  const name = raw.slice(SANDBOX_ORIGIN.length + SANDBOX_HANDED.length)
  return /^[0-9a-f]{32}$/.test(name) ? name : null
}

export type SandboxRoute = 'page' | 'page-script' | 'runtime' | null

/** Which sandbox file a request is for; null for everything else (refused). */
export function routeSandboxRequest(method: string, raw: string): SandboxRoute {
  if (method !== 'GET') return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.origin !== SANDBOX_ORIGIN || url.username || url.password || url.search || url.hash) return null
  if (url.pathname === '/index.html') return 'page'
  if (url.pathname === '/index.js') return 'page-script'
  if (url.pathname === '/runtime.js') return 'runtime'
  return null
}

/** Requests the session lets through at all (everything else is cancelled): sandbox files and the page's own blob: URLs. */
export function allowSandboxRequest(raw: string): boolean {
  if (raw.startsWith(`blob:${SANDBOX_ORIGIN}/`)) return true
  return routeSandboxRequest('GET', raw) !== null
}

/** The sandbox page: runs one job at a time in a fresh worker and terminates it at the deadline. */
export const SANDBOX_PAGE_SCRIPT = `
"use strict";
(() => {
  const runtime = ${JSON.stringify(SANDBOX_RUNTIME)};
  let busy = false;
  window.__runPaint = (job) => new Promise((resolve) => {
    if (busy) { resolve({ ok: false, error: 'busy' }); return; }
    busy = true;
    const started = performance.now();
    const code = 'importScripts(' + JSON.stringify(runtime) + ');\\n' + job.code;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    let worker;
    const finish = (result) => {
      clearTimeout(timer);
      try { worker && worker.terminate(); } catch (e) {}
      URL.revokeObjectURL(url);
      busy = false;
      result.ms = Math.round(performance.now() - started);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), job.timeoutMs);
    try { worker = new Worker(url); } catch (e) { finish({ ok: false, error: 'The sandbox could not start a worker: ' + e }); return; }
    worker.onmessage = (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') { finish({ ok: false, error: 'The script produced no result.' }); return; }
      if (data.ok) {
        const cels = (data.output && data.output.cels || []).map((c) => ({ layer: String(c.layer), frame: c.frame | 0, data: encode(c.data) }));
        finish({ ok: true, output: Object.assign({}, data.output, { cels }) });
      } else finish({ ok: false, error: String(data.error), name: String(data.name || ''), stack: String(data.stack || '') });
    };
    worker.onerror = (event) => { event.preventDefault(); finish({ ok: false, error: String(event.message || 'Script error'), line: event.lineno | 0, column: event.colno | 0, syntax: true }); };
    worker.onmessageerror = () => finish({ ok: false, error: 'The script result could not be read.' });
    const input = JSON.parse(job.input);
    input.cels = (input.cels || []).map((c) => ({ layer: c.layer, frame: c.frame, data: new Uint8Array(c.data) }));
    worker.postMessage(input, input.cels.map((c) => c.data.buffer));
  });
  function encode(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
})();
`

export function sandboxPageHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Paint sandbox</title></head><body><script src="/index.js"></script></body></html>`
}

/** Error text for a failed run, with the script line when known. */
export function describeSandboxError(result: { error: string; line?: number; column?: number; stack?: string; syntax?: boolean }, mapLine: (line: number) => string | null, timeoutMs: number): string {
  if (result.error === 'timeout') return `The script ran longer than ${Math.round(timeoutMs / 100) / 10} s and was stopped. Look for an endless loop, or draw less per run.`
  if (result.syntax && result.line) {
    const at = mapLine(result.line - 1)
    return `${at ? `${at}: ` : ''}${result.error.replace(/^Uncaught /, '')}`
  }
  const frames = [...(result.stack ?? '').matchAll(/blob:[^\s)]+?:(\d+):(\d+)/g)]
  for (const frame of frames) {
    const at = mapLine(Number(frame[1]) - 1)
    if (at) return `${at}: ${result.error}`
  }
  return result.error
}

/** Validates the sandbox's answer (it is untrusted output) and decodes its cels. */
export function decodeOutput(raw: Record<string, unknown>): NonNullable<Extract<PaintRunResult, { ok: true }>['output']> {
  const arr = (v: unknown) => (Array.isArray(v) ? v : [])
  const str = (v: unknown, max = 200) => String(v ?? '').slice(0, max)
  let bytes = 0
  const cels = arr(raw.cels).slice(0, 64 * 256).map((c) => {
    const data = base64ToBytes(str((c as { data?: unknown }).data, SCRIPT_LIMITS.maxOutputBytes * 2))
    bytes += data.length
    if (bytes > SCRIPT_LIMITS.maxOutputBytes) throw new Error('the script produced too much pixel data')
    return { layer: str((c as { layer?: unknown }).layer, 80), frame: Number((c as { frame?: unknown }).frame) | 0, data }
  })
  const num = (v: unknown, lo: number, hi: number, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback
  }
  return {
    cels,
    newLayers: arr(raw.newLayers).slice(0, 64).map((l) => ({ name: str((l as { name?: unknown }).name, 80), tags: arr((l as { tags?: unknown }).tags).slice(0, 16).map((t) => str(t, 60)) })),
    frameCount: raw.frameCount === null || raw.frameCount === undefined ? null : num(raw.frameCount, 1, 256, 1) | 0,
    durations: arr(raw.durations).slice(0, 256).map((d) => ({ frame: num((d as { frame?: unknown }).frame, 0, 255, 0) | 0, ms: num((d as { ms?: unknown }).ms, 10, 60_000, 100) | 0 })),
    animations: arr(raw.animations).slice(0, 64).map((a) => {
      const x = a as Record<string, unknown>
      return { name: str(x.name, 60) || 'anim', from: num(x.from, 0, 255, 0) | 0, to: num(x.to, 0, 255, 0) | 0, loop: x.loop !== false, direction: x.direction === 'pingpong' ? 'pingpong' as const : 'forward' as const }
    }),
    addedColors: arr(raw.addedColors).slice(0, 255).map((c) => ({ name: str((c as { name?: unknown }).name, 60), color: str((c as { color?: unknown }).color, 12) })),
    addedRamps: arr(raw.addedRamps).slice(0, 64).map((r) => ({ name: str((r as { name?: unknown }).name, 60), colors: arr((r as { colors?: unknown }).colors).slice(0, 32).map((v) => num(v, 1, 255, 1) | 0) })),
    logs: arr(raw.logs).slice(0, 200).map((l) => str(l, 500)),
  }
}

