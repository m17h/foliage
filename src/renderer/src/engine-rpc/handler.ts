/**
 * Renderer side of Engine RPC: executes calls from the main process (agent
 * tools) against the live editor. Scene edits go through the scene store, so
 * they render immediately, autosave, and land in the user's undo history.
 */
import type { EngineRpcMethods, EngineRpcRequest, RendererEngineRpcMethod } from '@shared/engine-rpc'
import { takeReadNotes } from '@shared/repair-input'
import { bridge } from '@/lib/bridge'
import { sceneStore, waitForGestureEnd } from '@/store/scene'
import { runAsAi } from '@/store/ai-edits'
import { takeClaudeNotes } from '@/store/pixel-scope'
import { landing } from './landing'

// Share the pending load so concurrent requests resume in arrival order.
let methods: Promise<typeof import('./methods')> | undefined

/** Requests running now; main may cancel one (Stop, a timeout) and it then changes nothing more. */
const running = new Map<number, AbortController>()
type Outcome = { ok: true; result: unknown } | { ok: false; error: string }
/** Operations seen (op id → its answer, null while it runs): a repeat is answered again, never applied twice. */
const seenOps = new Map<string, Outcome | null>()
const SEEN_OPS_LIMIT = 2000

function rememberOp(opId: string, outcome: Outcome | null): void {
  seenOps.delete(opId)
  seenOps.set(opId, outcome)
  while (seenOps.size > SEEN_OPS_LIMIT) seenOps.delete(seenOps.keys().next().value!)
}

/**
 * Throws (nothing changes) when a call may no longer act: main cancelled it,
 * or (agent calls) the project or scene it arrived in is no longer open.
 * Run after any wait and, through the scene store, right before an edit lands.
 */
function stillValid(request: EngineRpcRequest, at: ReturnType<typeof landing>): void {
  if (running.get(request.id)?.signal.aborted) throw new Error('Not done: the turn was stopped or the call timed out before it ran. Nothing was changed.')
  if (!request.op) return
  const now = landing()
  if (now.project !== at.project) throw new Error('Not done: another project was opened while this call waited. Nothing was changed.')
  if (now.scene !== at.scene) throw new Error(`Not done: the open scene changed (${at.scene ?? 'none'} to ${now.scene ?? 'none'}) while this call waited. Nothing was changed; check with describe_scene.`)
}

/** The answer with what was read differently from how it was written. */
function withRead(result: unknown, note: string): unknown {
  if (!note || !result || typeof result !== 'object' || Array.isArray(result)) return result
  const said = result as { text?: unknown; summary?: unknown }
  if (typeof said.text === 'string') return { ...result, text: `${said.text}\n${note}` }
  if (typeof said.summary === 'string') return { ...result, summary: `${said.summary}\n${note}` }
  return { ...result, note }
}

async function dispatch(request: EngineRpcRequest): Promise<void> {
  if (!request || !Number.isSafeInteger(request.id) || request.id < 1) return
  const op = request.op && typeof request.op.id === 'string' && request.op.id ? request.op : undefined
  if (op && seenOps.has(op.id)) {
    // The same operation again: never applied twice. Its answer, or that it is still running.
    const outcome = seenOps.get(op.id) ?? { ok: false as const, error: 'This call is already running. Check with describe_scene before retrying.' }
    bridge.send('engine-rpc:response', { id: request.id, ...outcome })
    return
  }
  if (op) rememberOp(op.id, null)
  const at = landing()
  const controller = new AbortController()
  running.set(request.id, controller)
  let outcome: Outcome
  try {
    const { handlers, schemas } = await (methods ??= import('./methods'))
    stillValid(request, at)
    if (!Object.hasOwn(schemas, request.method)) throw new Error(`Unknown engine method "${request.method}".`)
    const method = request.method as RendererEngineRpcMethod
    const handler = handlers[method] as ((params: unknown) => unknown) | undefined
    if (!handler) throw new Error(`Unknown engine method "${request.method}".`)
    const params = schemas[method].parse(request.params)
    // Never cut off a drag the user is making: wait for it to end (calls keep their order).
    // Edits made while the call runs are the AI's: they respect locks (store/scene.ts).
    // Play calls (long, and they edit nothing) are left out, so the user's edits meanwhile stay theirs.
    const play = method.startsWith('game.')
    if (!play) await waitForGestureEnd()
    // A call that waited may have been cancelled, or the user opened another scene meanwhile.
    stillValid(request, at)
    // Changes are stamped with the reply and action that made them ("Undo Claude's changes" restores exactly those).
    const origin = op ? { reply: op.turn, action: op.id } : null
    let result = method === 'game.runCheck'
      ? await handlers[method](params as EngineRpcMethods['game.runCheck']['params'], controller.signal)
      : play ? await handler(params) : await runAsAi(() => handler(params), () => stillValid(request, at), origin)
    // Pixel files Claude changed on disk that touched protected art were put back (store/pixel.ts): it hears so here.
    if (method.startsWith('pixel.')) {
      const notes = takeClaudeNotes()
      const text = (result as { text?: unknown } | null)?.text
      if (notes.length && typeof text === 'string') result = { ...(result as object), text: [...notes, text].join('\n') } as typeof result
    }
    outcome = { ok: true, result: withRead(result, takeReadNotes()) }
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    running.delete(request.id)
  }
  if (op) rememberOp(op.id, outcome)
  bridge.send('engine-rpc:response', { id: request.id, ...outcome })
}

/** Starts answering Engine RPC requests. Returns a function that stops it. */
export function startEngineRpc(): () => void {
  const stopRequests = bridge.on('engine-rpc:request', (request) => void dispatch(request))
  const stopCancels = bridge.on('engine-rpc:cancel', (cancel) => {
    if (cancel) running.get(cancel.id)?.abort()
  })
  return () => {
    stopRequests()
    stopCancels()
    for (const controller of running.values()) controller.abort()
  }
}
