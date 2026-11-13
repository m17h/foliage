/**
 * Hands a request to the coding agent without sending it: the text goes into
 * the active conversation's composer, the agent panel opens if hidden and
 * the composer takes focus, so the user can read, adjust and send it.
 *
 * Used by "Fix with AI" (console, behavior cards), "Create a new behavior…"
 * and other places where the next step is "ask the agent".
 */
import { useAgentUi } from '@/panels/agent/lib/ui-store'
import { agentStore } from '@/store/agent'
import { focusAgentInput } from './commands'

/** Text of the last hand-off per thread, so a second hand-off replaces it instead of piling up. */
const lastHandoff = new Map<string, string>()

export function draftAgentRequest(text: string): void {
  const threadId = agentStore.getState().activeThreadId
  const ui = useAgentUi.getState()
  const current = (ui.drafts[threadId] ?? '').trim()
  const request = text.trim()
  // Keep what the user typed themselves; replace an earlier hand-off they did not touch.
  let next = request
  if (current && current !== lastHandoff.get(threadId)) next = current.includes(request) ? current : `${current}\n\n${request}`
  ui.setDraft(threadId, next)
  lastHandoff.set(threadId, next)
  focusAgentInput()
}
