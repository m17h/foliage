/**
 * Main-process client for Engine RPC (see `@shared/engine-rpc`). Sends a
 * request to the live editor in the renderer and resolves with its reply.
 */
import type {
  EngineRpcMethod,
  EngineRpcParams,
  EngineRpcResponse,
  EngineRpcResult,
  MainEngineRpcMethod,
} from '@shared/engine-rpc'
import type { WebContents } from 'electron'
import { emit, getMainWindow, listen } from './context'

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  contents: WebContents
}

const pending = new Map<number, Pending>()

type LocalHandler<M extends MainEngineRpcMethod> = (params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>
const localHandlers = new Map<EngineRpcMethod, LocalHandler<MainEngineRpcMethod>>()

/** Implements an engine method in the main process (it may call the renderer itself). */
export function registerLocalEngineMethod<M extends MainEngineRpcMethod>(method: M, handler: LocalHandler<M>): void {
  localHandlers.set(method, handler as unknown as LocalHandler<MainEngineRpcMethod>)
}

/** Play-mode calls build, start a game and wait for it, so they get longer than the default 15 s. */
const DEFAULT_TIMEOUTS: Partial<Record<EngineRpcMethod, number>> = {
  'game.play': 90_000,
  'game.input': 40_000,
  'game.listBehaviors': 30_000,
  'game.state': 20_000,
  'rig.fromImage': 60_000,
  'rig.view': 30_000,
  'rig.create': 30_000,
  'bake.create': 120_000,
  'bake.update': 120_000,
  'bake.preview': 60_000,
  'bake.touchUp': 90_000,
  // Turn into a splat: pictures and fusion take seconds; Good / Best train with Brush for minutes.
  'splat.make': 3_600_000,
  'splat.view': 90_000,
  'splat.place': 60_000,
}
let nextId = 1
const observed = new WeakSet<WebContents>()

export function registerEngineRpc(): void {
  listen('engine-rpc:response', (response: EngineRpcResponse) => {
    if (!response || !Number.isSafeInteger(response.id) || typeof response.ok !== 'boolean' ||
      (!response.ok && typeof response.error !== 'string')) return
    const entry = pending.get(response.id)
    if (!entry) return
    pending.delete(response.id)
    clearTimeout(entry.timer)
    if (response.ok) entry.resolve(response.result)
    else entry.reject(new Error(response.error))
  })
}

/**
 * Calls a method on the live editor. Rejects with a descriptive error when
 * the editor is unavailable, the call fails, or it times out.
 */
export function invokeEngine<M extends EngineRpcMethod>(
  method: M,
  params: EngineRpcParams<M>,
  options: { timeoutMs?: number } = {},
): Promise<EngineRpcResult<M>> {
  const local = localHandlers.get(method)
  if (local) return (local as unknown as (params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>)(params)
  return new Promise<EngineRpcResult<M>>((resolve, reject) => {
    const contents = getMainWindow()?.webContents
    if (!contents || contents.isDestroyed() || contents.isLoadingMainFrame()) {
      reject(new Error('The editor window is not ready.'))
      return
    }
    if (!observed.has(contents)) {
      observed.add(contents)
      const abort = () => {
        for (const [id, entry] of pending) {
          if (entry.contents !== contents) continue
          pending.delete(id)
          clearTimeout(entry.timer)
          entry.reject(new Error('The editor reloaded or disconnected.'))
        }
      }
      contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) abort()
      })
      contents.on('render-process-gone', abort)
      contents.once('destroyed', abort)
    }
    if (!Number.isSafeInteger(nextId)) {
      reject(new Error('Engine request ids exhausted. Restart the editor.'))
      return
    }
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Editor did not respond to "${method}" in time.`))
    }, Number.isFinite(options.timeoutMs) ? Math.max(1, Math.min(options.timeoutMs!, 120_000)) : DEFAULT_TIMEOUTS[method] ?? 15_000)

    pending.set(id, {
      resolve: resolve as (value: unknown) => void,
      reject,
      timer,
      contents,
    })

    try {
      if (emit('engine-rpc:request', { id, method, params })) return
      throw new Error('The editor window is not available.')
    } catch (err) {
      pending.delete(id)
      clearTimeout(timer)
      reject(err)
    }
  })
}
