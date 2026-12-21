/**
 * Panel-local UI state that must survive switching conversations: composer
 * drafts per thread, which transcript rows the user expanded or collapsed,
 * and permission answers sent but not yet confirmed by the host.
 */
import { create } from 'zustand'
import type { AgentPermissionDecision } from '@shared/agent'
import type { AgentTag } from '@shared/agent-tags'
import { agentStore } from '@/store/agent'

interface AgentUiState {
  drafts: Record<string, string>
  /** What was tagged for the messages being written (tags/draft.ts); the ones a draft still names are sent. */
  tags: Record<string, AgentTag[]>
  /** Explicit expand/collapse choices by item id; absent = the row's default. */
  expanded: Record<string, boolean>
  /** Decisions sent for a permission request, until the host resolves it. */
  responded: Record<string, AgentPermissionDecision>
  /** The list of conversations covers the chat. */
  listOpen: boolean
  /** The conversation about to be deleted, until the user confirms. */
  deleting: string | null
  /** "Try separately" is on for the next message of these conversations: how many versions (store/experiments.ts). */
  separately: Record<string, number>
  setSeparately(threadId: string, versions: number): void
  setDraft(threadId: string, text: string): void
  setTags(threadId: string, tags: AgentTag[]): void
  /** Text and tags together (a message kept from before, or taken back out of the queue). */
  restoreDraft(threadId: string, text: string, tags: AgentTag[]): void
  setExpanded(itemId: string, open: boolean): void
  setListOpen(open: boolean): void
  askDelete(threadId: string | null): void
}

export const useAgentUi = create<AgentUiState>((set) => ({
  drafts: {},
  tags: {},
  expanded: {},
  responded: {},
  listOpen: false,
  deleting: null,
  separately: {},
  setSeparately(threadId, versions) {
    set((state) => {
      const separately = { ...state.separately }
      if (versions > 0) separately[threadId] = Math.min(3, versions)
      else delete separately[threadId]
      return { separately }
    })
  },
  setDraft(threadId, text) {
    set((state) => (state.drafts[threadId] === text ? state : { drafts: { ...state.drafts, [threadId]: text } }))
  },
  setTags(threadId, tags) {
    set((state) => ({ tags: { ...state.tags, [threadId]: tags } }))
  },
  restoreDraft(threadId, text, tags) {
    set((state) => ({ drafts: { ...state.drafts, [threadId]: text }, tags: { ...state.tags, [threadId]: tags } }))
  },
  setExpanded(itemId, open) {
    set((state) => ({ expanded: { ...state.expanded, [itemId]: open } }))
  },
  setListOpen: (listOpen) => set({ listOpen }),
  askDelete: (deleting) => set({ deleting }),
}))

/** Answers a permission request once (repeat clicks / key presses are ignored). */
export function answerPermission(requestId: string, decision: AgentPermissionDecision) {
  if (useAgentUi.getState().responded[requestId]) return
  useAgentUi.setState((state) => ({ responded: { ...state.responded, [requestId]: decision } }))
  agentStore.getState().respondPermission(requestId, decision)
}

/** Asks the composer to take focus (same event the app shell dispatches). */
export function focusComposer() {
  useAgentUi.getState().setListOpen(false)
  window.dispatchEvent(new CustomEvent('foliage:focus-agent-input'))
}
