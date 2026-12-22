/**
 * Main-process client for Engine RPC (see `@shared/engine-rpc`). Sends a
 * request to the live editor in the renderer and resolves with its reply.
 */
import { randomUUID } from 'node:crypto'
import {
  ENGINE_TIMEOUT_HINT,
  type EngineRpcMethod,
  type EngineRpcParams,
  type EngineRpcResponse,
  type EngineRpcResult,
  type MainEngineRpcMethod,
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

/** Long enough that a big scene on a busy computer finishes: a timeout leaves the agent not knowing whether it happened. */
const DEFAULT_TIMEOUT = 45_000
/** Calls that build, start a game, bake or render get longer than that. */
const DEFAULT_TIMEOUTS: Partial<Record<EngineRpcMethod, number>> = {
  'game.play': 90_000,
  'game.runCheck': 105_000,
  // A scene that has just opened reads its materials and makes its shaders first.
  'viewport.capture': 105_000,
  // A dressed start (a village with its river and props) can take longer on a busy machine; a timeout leaves its outcome unknown.
  'tilemap.create': 60_000,
  // The first 3D character may load a rig, retarget a pack and render a preview.
  'character.setup': 60_000,
  'rig.fromImage': 60_000,
  'pixel.script': 90_000,
  'bake.create': 120_000,
  'bake.update': 120_000,
  'bake.preview': 60_000,
  'bake.touchUp': 90_000,
  // A long song is rendered and measured before the answer.
  'song.compose': 120_000,
  'sound.describe': 60_000,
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

export interface EngineCallOptions {
  timeoutMs?: number
  /** The agent turn making the call: the request carries an operation identity the editor checks before applying it. */
  turn?: string
  /** The action's id within the turn (the operation id; ledger and editor stamps use it). Default: a new one. */
  action?: string
  /** Stopping the turn: the editor is told to drop the call if it has not applied it yet. */
  signal?: AbortSignal
  /** The project folder the call acts on: one the window does not show goes to its hidden editor (experiments/hosts.ts). */
  project?: string
}

/**
 * Sends calls for a folder the window does not show to the editor that has it (experiments/index.ts):
 * null when the window takes the call; WINDOW when it turned out to be the window's after all.
 */
export type EngineRouter = (method: EngineRpcMethod, params: unknown, options: EngineCallOptions & { timeoutMs: number }) => Promise<unknown> | null
let router: EngineRouter | null = null
export const ROUTED_TO_WINDOW = Symbol('window')
export function setEngineRouter(next: EngineRouter | null): void {
  router = next
}
/** How long a call may take in the editor (its own limit, or the method's). */
export const engineTimeout = (method: EngineRpcMethod, timeoutMs?: number, params?: unknown): number => {
  if (Number.isFinite(timeoutMs)) return Math.max(1, Math.min(timeoutMs!, 600_000))
  const own = DEFAULT_TIMEOUTS[method] ?? DEFAULT_TIMEOUT
  if (method === 'game.play') return Math.min(180_000, own + (Number((params as { waitMs?: number } | undefined)?.waitMs) || 0))
  // Input takes as long as its steps, plus code run in the game and the report after it.
  if (method !== 'game.input') return own
  const steps = (params as { steps?: { ms?: number }[] } | undefined)?.steps
  return own + (Array.isArray(steps) ? steps.reduce((sum, step) => sum + (Number(step?.ms) || 0), 0) : 0)
}

/** Tells the editor main no longer waits for request `id` (it refuses the call if it has not changed anything yet). */
function cancelInEditor(id: number): void {
  try { emit('engine-rpc:cancel', { id }) } catch { /* the window is gone: nothing will apply it */ }
}

/**
 * Calls a method on the live editor. Rejects with a descriptive error when
 * the editor is unavailable, the call fails, or it times out. A timeout or a
 * stopped turn also cancels the call in the editor, so it cannot land later.
 */
export function invokeEngine<M extends EngineRpcMethod>(
  method: M,
  params: EngineRpcParams<M>,
  options: EngineCallOptions = {},
): Promise<EngineRpcResult<M>> {
  if (options.project && router) {
    const routed = router(method, params, { ...options, timeoutMs: engineTimeout(method, options.timeoutMs, params) })
    if (routed) return routed.then((value) => (value === ROUTED_TO_WINDOW ? invokeEngine(method, params, { ...options, project: undefined }) : value)) as Promise<EngineRpcResult<M>>
  }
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
    const { signal } = options
    if (signal?.aborted) {
      reject(new Error('The turn was stopped.'))
      return
    }
    const id = nextId++
    const onAbort = () => {
      if (!pending.delete(id)) return
      clearTimeout(timer)
      cancelInEditor(id)
      reject(new Error('The turn was stopped.'))
    }
    const settle = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
      signal?.removeEventListener('abort', onAbort)
      fn(...args)
    }
    const timer = setTimeout(() => {
      if (!pending.delete(id)) return
      signal?.removeEventListener('abort', onAbort)
      cancelInEditor(id)
      reject(new Error(`The editor did not answer "${method}" in time. ${ENGINE_TIMEOUT_HINT}`))
    }, engineTimeout(method, options.timeoutMs, params))

    pending.set(id, {
      resolve: settle(resolve as (value: unknown) => void),
      reject: settle(reject),
      timer,
      contents,
    })
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const op = options.turn ? { id: options.action ?? randomUUID(), turn: options.turn } : undefined
      if (emit('engine-rpc:request', { id, method, params, ...(op ? { op } : {}) })) return
      throw new Error('The editor window is not available.')
    } catch (err) {
      pending.delete(id)
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    }
  })
}
