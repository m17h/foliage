/**
 * Hands a request to the AI without sending it (see `shell/agent-handoff`).
 * Menus give focus back to their trigger as they close, so the chat box is
 * focused again once the menu is gone.
 *
 * A request about a selection also carries its limit ("Claude may change:
 * frames 4–11 · area … · layer …"): the composer shows it as a chip the user
 * can drop, and the reply to the message is held to it (store/pixel-scope.ts).
 */
import type { PixelScope } from '@shared/pixel/protect'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { focusAgentInput } from '@/shell/commands'
import { agentStore } from '@/store/agent'
import { setDraftScope } from '@/store/pixel-scope'

export function handOff(text: string, scope?: PixelScope | null): void {
  draftAgentRequest(text)
  if (scope) setDraftScope(agentStore.getState().activeThreadId, scope)
  setTimeout(focusAgentInput, 120)
}
