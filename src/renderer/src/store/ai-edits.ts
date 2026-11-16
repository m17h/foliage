/**
 * Marks the editor changes the AI makes through Engine RPC (see
 * engine-rpc/handler.ts `dispatch`), so the scene store can treat them
 * differently from the user's own: they respect locks and never cut off a
 * drag the user is in the middle of.
 *
 * A change counts as the AI's while one of its calls runs, except a change
 * made while the browser is handling a user event (a click, a key, a drag),
 * which is always the user's even if an AI call is waiting meanwhile.
 */
let depth = 0

/** Runs one AI call: changes made while it runs are the AI's. */
export async function runAsAi<T>(fn: () => T | Promise<T>): Promise<T> {
  depth++
  try {
    return await fn()
  } finally {
    depth--
  }
}

/** True when the change being made now comes from the AI. */
export function isAiEdit(): boolean {
  if (depth <= 0) return false
  const current = (globalThis as { event?: unknown }).event
  return !current
}
