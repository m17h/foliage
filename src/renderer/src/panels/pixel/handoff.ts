/**
 * Hands a request to the AI without sending it (see `shell/agent-handoff`).
 * Menus give focus back to their trigger as they close, so the chat box is
 * focused again once the menu is gone.
 */
import { draftAgentRequest } from '@/shell/agent-handoff'
import { focusAgentInput } from '@/shell/commands'

export function handOff(text: string): void {
  draftAgentRequest(text)
  setTimeout(focusAgentInput, 120)
}
