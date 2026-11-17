/**
 * Marks the editor changes the AI makes through Engine RPC (see
 * engine-rpc/handler.ts `dispatch`), so the scene store can treat them
 * differently from the user's own: they respect locks and never cut off a
 * drag the user is in the middle of.
 *
 * A change counts as the AI's while one of its calls runs, except a change
 * made while the browser is handling a user event (a click, a key, a drag),
 * which is always the user's even if an AI call is waiting meanwhile.
 *
 * A call may bring a check (`runAsAi(fn, check)`): it throws when the call
 * must no longer change anything (the turn was stopped, the scene or project
 * it reached is no longer open). The scene store runs it right before an AI
 * edit lands (`checkAiCalls`): the check of the call whose code is running
 * (its synchronous start), or else of the only call in progress. With several
 * calls awaiting at once, an edit cannot be told apart and is not checked.
 *
 * A call also brings its identity (`origin`: the reply and the action within
 * it, shared/agent.ts `EditOrigin`): every history step and file write the
 * call makes is stamped with it (`currentAiOrigin`, history-stamp.ts), so
 * "Undo Claude's changes" knows exactly which changes were Claude's.
 */
import type { EditOrigin } from '@shared/agent'

interface Call {
  check: (() => void) | null
  origin: EditOrigin | null
}

const calls = new Set<Call>()
let current: Call | null = null
/** Told when an AI call starts and ends (store/turn-edits.ts: what the AI changed during a reply). */
const observers = new Set<(phase: 'start' | 'end') => void>()

/** Calls `listener` as each AI call starts and ends. Returns a function that stops it. */
export function observeAiCalls(listener: (phase: 'start' | 'end') => void): () => void {
  observers.add(listener)
  return () => observers.delete(listener)
}
const tell = (phase: 'start' | 'end') => {
  for (const listener of observers) {
    try { listener(phase) } catch { /* an observer never breaks the call */ }
  }
}

/** Runs one AI call: changes made while it runs are the AI's (and carry `origin`). */
export async function runAsAi<T>(fn: () => T | Promise<T>, check?: () => void, origin?: EditOrigin | null): Promise<T> {
  tell('start')
  // A fresh object per call, so two calls never share one entry.
  const call: Call = { check: check ? () => check() : null, origin: origin ?? null }
  calls.add(call)
  const outer = current
  current = call
  let running: T | Promise<T>
  try {
    running = fn()
  } catch (error) {
    current = outer
    calls.delete(call)
    tell('end')
    throw error
  }
  current = outer
  try {
    return await running
  } finally {
    calls.delete(call)
    tell('end')
  }
}

/** True when the change being made now comes from the AI. */
export function isAiEdit(): boolean {
  if (!calls.size) return false
  const event = (globalThis as { event?: unknown }).event
  return !event
}

/**
 * The identity of the AI call making the change now: the call whose code is
 * running, else the only call in progress, else (several awaiting at once)
 * the latest one when they all belong to the same reply. Null for the user's
 * changes, and for AI calls that came without an identity.
 */
export function currentAiOrigin(): EditOrigin | null {
  if (!isAiEdit()) return null
  if (current) return current.origin
  let last: EditOrigin | null = null
  for (const call of calls) {
    if (!call.origin) continue
    if (last && last.reply !== call.origin.reply) return null
    last = call.origin
  }
  return last
}

/** Throws (nothing changes) when an AI call in progress may no longer change things. */
export function checkAiCalls(): void {
  if (current?.check) {
    current.check()
    return
  }
  const checked = [...calls].filter((c) => c.check)
  if (checked.length === 1) checked[0]!.check!()
}
