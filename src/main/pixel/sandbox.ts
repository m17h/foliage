/**
 * The paint-script sandbox: where code written by an agent (or a user) to
 * draw pixel art runs.
 *
 * Isolation, layer by layer:
 * 1. A separate renderer process: an unattached WebContentsView (never
 *    shown, no preload, `sandbox: true`, context isolation, no Node in the
 *    page or its workers, no devtools, no dialogs, no webviews, no popups,
 *    no navigation away from the sandbox page).
 * 2. Its own in-memory session (`foliage-paint-sandbox`): no cookies, storage
 *    or cache shared with the editor or the game; every permission request
 *    is denied; downloads are cancelled.
 * 3. That session's `https` protocol is answered by us: only the sandbox
 *    page and the paint runtime exist; every other request (any host, any
 *    scheme) is cancelled before it leaves the process.
 * 4. A strict CSP (no network, no eval, scripts only from the page and its
 *    own blob: URLs).
 * 5. The script itself runs in a dedicated Worker created per run (no DOM,
 *    no access to the page), which also removes network, storage, timers
 *    and nested workers from its scope before the script starts.
 *
 * Limits: the page terminates the worker at the time limit (default 5 s,
 * at most 20 s); the main process also kills the whole sandbox process if
 * it does not answer shortly after, or if its memory goes over the limit
 * (default 1 GB), and recreates it for the next run. Scripts only return
 * data (cels as bytes, a few settings); the editor validates and applies it.
 */
import { app, session, WebContentsView, type Session, type WebContents } from 'electron'
import { join } from 'node:path'
import { mapScriptLine, wrapScript } from '@shared/pixel/script-runtime'
import type { PaintRunRequest, PaintRunResult } from '@shared/pixel/rpc'
export { SCRIPT_LIMITS }
import { getEnginePaths } from '../game/engine-paths'
import { handedName, SANDBOX_CSP, SANDBOX_CSP_HANDED, SANDBOX_PAGE, SANDBOX_PAGE_SCRIPT, SANDBOX_PARTITION, allowSandboxRequest, decodeOutput, describeSandboxError, routeSandboxRequest, sandboxPageHtml, SCRIPT_LIMITS } from './policy'

export interface Sandbox {
  /** The sandbox page, started when it is not running. */
  contents(): Promise<WebContents>
  /** Ends its process at once. */
  destroy(): void
  /** What its workers load, as text: another text may work differently. */
  runtime(): Promise<string>
}

/** An isolated page with its own process and session; `runtime` is the file under src/shared its workers load. */
export function createSandbox(options: {
  partition: string
  pageScript: string
  runtime: string[]
  /** Gives the page what the main process put aside for it under a one-time name; without it the page can read nothing at all. */
  handed?: (name: string) => Uint8Array<ArrayBuffer> | null
}): Sandbox {
  let runtimeCode: Promise<string> | null = null

  /** Bundles the runtime once per app run. */
  function runtime(): Promise<string> {
    runtimeCode ??= (async () => {
      const paths = getEnginePaths()
      if (!paths) throw new Error('The engine sources were not found; scripts cannot run.')
      const esbuild = await import('esbuild')
      const result = await esbuild.build({
        entryPoints: [join(paths.sharedDir, ...options.runtime)],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'chrome120',
        minify: true,
        legalComments: 'none',
        logLevel: 'silent',
      })
      return result.outputFiles[0]!.text
    })().catch((err) => {
      runtimeCode = null
      throw err
    })
    return runtimeCode
  }

  let ses: Session | null = null

  function sandboxSession(): Session {
    if (ses) return ses
    const s = session.fromPartition(options.partition, { cache: false })
    const headers = { 'Content-Security-Policy': options.handed ? SANDBOX_CSP_HANDED : SANDBOX_CSP, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Opener-Policy': 'same-origin' }
    s.protocol.handle('https', async (request) => {
      const route = routeSandboxRequest(request.method, request.url)
      if (route === 'page') return new Response(sandboxPageHtml(), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
      if (route === 'page-script') return new Response(options.pageScript, { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } })
      if (route === 'runtime') return new Response(await runtime(), { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } })
      const name = options.handed && handedName(request.method, request.url)
      const bytes = name ? options.handed?.(name) : null
      if (bytes) return new Response(bytes, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } })
      return new Response('Not available in the sandbox.', { status: 403, headers })
    })
    for (const scheme of ['http', 'ws', 'wss', 'file']) {
      try {
        s.protocol.handle(scheme, () => new Response('Not available in the sandbox.', { status: 403 }))
      } catch {
        // Some schemes cannot be handled; the request filter below still cancels them.
      }
    }
    s.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !(allowSandboxRequest(details.url) || (options.handed && handedName('GET', details.url))) }))
    s.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    s.setPermissionCheckHandler(() => false)
    s.setDevicePermissionHandler(() => false)
    s.on('will-download', (event) => event.preventDefault())
    ses = s
    return s
  }

  let view: WebContentsView | null = null
  let ready: Promise<WebContents> | null = null

  function destroy(): void {
    const current = view
    view = null
    ready = null
    try {
      if (current && !current.webContents.isDestroyed()) current.webContents.close({ waitForBeforeUnload: false })
    } catch {
      // Already gone.
    }
    try {
      const pid = current?.webContents.getOSProcessId()
      if (pid && pid > 0) process.kill(pid)
    } catch {
      // The process ended with the page.
    }
  }

  function contents(): Promise<WebContents> {
    ready ??= (async () => {
      const v = new WebContentsView({
        webPreferences: {
          session: sandboxSession(),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInWorker: false,
          nodeIntegrationInSubFrames: false,
          webviewTag: false,
          spellcheck: false,
          images: false,
          webgl: false,
          backgroundThrottling: false,
          disableDialogs: true,
          navigateOnDragDrop: false,
          devTools: false,
          safeDialogs: true,
        },
      })
      view = v
      const page = v.webContents
      page.setWindowOpenHandler(() => ({ action: 'deny' }))
      page.on('will-navigate', (event) => event.preventDefault())
      page.on('will-redirect', (event) => event.preventDefault())
      page.on('will-attach-webview', (event) => event.preventDefault())
      page.on('render-process-gone', () => {
        if (view === v) {
          view = null
          ready = null
        }
      })
      await page.loadURL(SANDBOX_PAGE)
      return page
    })().catch((err) => {
      destroy()
      throw err
    })
    return ready
  }

  return { contents, destroy, runtime }
}

const paint = createSandbox({ partition: SANDBOX_PARTITION, pageScript: SANDBOX_PAGE_SCRIPT, runtime: ['pixel', 'script-worker.ts'] })
const sandboxContents = paint.contents
const destroySandbox = paint.destroy

let queue: Promise<unknown> = Promise.resolve()

/** Runs one paint script in the sandbox. Never throws: failures come back as `{ ok: false, error }`. */
export function runPaintScript(request: PaintRunRequest): Promise<PaintRunResult> {
  const run = queue.then(() => runNow(request))
  queue = run.catch(() => undefined)
  return run
}

async function runNow(request: PaintRunRequest): Promise<PaintRunResult> {
  const started = Date.now()
  const fail = (error: string): PaintRunResult => ({ ok: false, error, ms: Date.now() - started })
  if (typeof request?.source !== 'string' || !request.input) return fail('Invalid script request.')
  if (request.source.length > SCRIPT_LIMITS.maxSourceLength) return fail(`The script is too long (over ${SCRIPT_LIMITS.maxSourceLength} characters).`)
  const timeoutMs = Math.max(100, Math.min(SCRIPT_LIMITS.maxTimeoutMs, Math.round(request.timeoutMs ?? SCRIPT_LIMITS.defaultTimeoutMs)))
  const modules = (request.modules ?? []).filter((m) => typeof m?.source === 'string' && typeof m.path === 'string').slice(0, 16)
  const { code, map } = wrapScript(request.source, modules)
  let contents: WebContents
  try {
    contents = await sandboxContents()
  } catch (err) {
    return fail(`The paint sandbox could not start: ${err instanceof Error ? err.message : String(err)}`)
  }
  const pid = contents.getOSProcessId()
  const input = { ...request.input, cels: (request.input.cels ?? []).map((c) => ({ layer: c.layer, frame: c.frame, data: Array.from(c.data) })) }
  let killed: string | null = null
  const kill = (why: string) => {
    if (killed) return
    killed = why
    destroySandbox()
  }
  return await new Promise<PaintRunResult>((resolve) => {
    let settled = false
    const done = (result: PaintRunResult) => {
      if (settled) return
      settled = true
      clearInterval(watch)
      clearTimeout(hard)
      contents.removeListener('render-process-gone', gone)
      resolve(result)
    }
    const gone = (_event: unknown, details: { reason: string }) => {
      done(fail(details.reason === 'oom' || killed === 'memory'
        ? `The script used more than ${SCRIPT_LIMITS.memoryLimitMb} MB of memory and was stopped.`
        : killed === 'hung' ? `The script did not stop at the ${timeoutMs / 1000} s limit and was killed.` : `The paint sandbox crashed (${details.reason}).`))
    }
    contents.on('render-process-gone', gone)
    const watch = setInterval(() => {
      const metric = app.getAppMetrics().find((m) => m.pid === pid)
      if (metric && metric.memory.workingSetSize / 1024 > SCRIPT_LIMITS.memoryLimitMb) {
        kill('memory')
        done(fail(`The script used more than ${SCRIPT_LIMITS.memoryLimitMb} MB of memory and was stopped.`))
      }
    }, 100)
    const hard = setTimeout(() => {
      kill('hung')
      done(fail(`The script did not stop at the ${timeoutMs / 1000} s limit and was killed.`))
    }, timeoutMs + 3000)
    contents.executeJavaScript(`window.__runPaint(${JSON.stringify({ code, input: JSON.stringify(input), timeoutMs })})`, false).then((raw: unknown) => {
      const r = raw as { ok: boolean; error?: string; line?: number; column?: number; stack?: string; syntax?: boolean; output?: Record<string, unknown>; ms?: number }
      if (!r || typeof r !== 'object') return done(fail('The sandbox returned nothing.'))
      if (!r.ok) {
        return done({ ok: false, error: describeSandboxError({ error: String(r.error ?? 'Script failed.'), line: r.line, column: r.column, stack: r.stack, syntax: r.syntax }, (line) => mapScriptLine(line, map), timeoutMs), ms: r.ms ?? Date.now() - started })
      }
      try {
        done({ ok: true, output: decodeOutput(r.output ?? {}), ms: r.ms ?? Date.now() - started })
      } catch (err) {
        done(fail(`The script result was invalid: ${err instanceof Error ? err.message : String(err)}`))
      }
    }, (err: unknown) => {
      if (!killed) done(fail(`The paint sandbox failed: ${err instanceof Error ? err.message : String(err)}`))
    })
  })
}

/** Ends the sandbox (app quit, tests). */
export function shutdownPaintSandbox(): void {
  destroySandbox()
}
