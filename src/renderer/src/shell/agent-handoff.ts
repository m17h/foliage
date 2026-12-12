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
const lastHandoff = new Map<string, { draft: string; originalLength: number }>()

export function draftAgentRequest(text: string): void {
  const threadId = agentStore.getState().activeThreadId
  const ui = useAgentUi.getState()
  const current = ui.drafts[threadId] ?? ''
  const request = text.trim()
  const previous = lastHandoff.get(threadId)
  // Only replace our own unedited addition. Preserve the author's exact text,
  // including indentation, and never claim text they typed as a hand-off.
  const original = previous?.draft === current ? current.slice(0, previous.originalLength) : current
  if (!request || original.includes(request)) {
    lastHandoff.delete(threadId)
    ui.setDraft(threadId, original)
  } else {
    const draft = original ? `${original}\n\n${request}` : request
    lastHandoff.set(threadId, { draft, originalLength: original.length })
    ui.setDraft(threadId, draft)
  }
  focusAgentInput()
}
