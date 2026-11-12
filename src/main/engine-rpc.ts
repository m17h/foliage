/**
 * Main-process client for Engine RPC (see `@shared/engine-rpc`). Sends a
 * request to the live editor in the renderer and resolves with its reply.
 */
import type {
  EngineRpcMethod,
  EngineRpcParams,
  EngineRpcResponse,
  EngineRpcResult,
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
    }, Number.isFinite(options.timeoutMs) ? Math.max(1, Math.min(options.timeoutMs!, 120_000)) : 15_000)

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
