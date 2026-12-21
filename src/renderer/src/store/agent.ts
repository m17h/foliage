/**
 * Agent store: conversations with coding agents.
 *
 * The main process streams normalized `AgentEvent`s (see `@shared/agent`);
 * `reduceThread` folds them into an ordered list of chat items that the agent
 * panel renders. Events are buffered and applied once per animation frame so
 * fast token streams cost one render per frame, not one per token.
 *
 * Several conversations work at the same time; main keeps them out of each
 * other's way (main/agent/conversations.ts). While one works, a message is
 * either handed to the reply in progress (`steer`: Claude reads it at its next
 * step) or waits for its end (`enqueue`, sent by itself then, with the
 * selection and screen of the moment it was written). Each conversation has
 * its own model, reasoning level and permission mode, and all are kept with
 * the project (agent-persist.ts).
 */
import { create } from 'zustand'
import { AGENT_EFFORTS } from '@shared/agent'
import type {
  AgentConversationInfo,
  AgentEditorContext,
  AgentEffort,
  AgentEvent,
  AgentPermissionDecision,
  AgentPermissionMode,
  AgentProviderId,
  AgentProviderStatus,
  AgentRestorePlan,
  AgentRestoreRequest,
  AgentSessionTotals,
  AgentSubAgentState,
  AgentToolKind,
  AgentUndoNote,
  AgentUsage,
} from '@shared/agent'
import type { Result } from '@shared/project'
import { saveHistoryPicture } from '@/history/picture'
import type { ReplyReview } from '@shared/reply-review'
import type { AgentConnectionNotice } from '@shared/connections'
import { tagText, type AgentTag } from '@shared/agent-tags'
import type { PixelScope } from '@shared/pixel/protect'
import { findEntity } from '@shared/scene-ops'
import { bridge } from '@/lib/bridge'
import { refreshTags } from '@/tags/registry'
import { pixelStudioContext } from '@/panels/pixel/agent-context'
import { characterEditorContext } from '@/panels/character/agent-context'
import { boardContext } from './boards'
import { describeUnsaved, flushEditorSaves } from './flush-editor'
import { startTogether, togetherCard } from './agent-together'
import { forgetConversation, readConversation, startConversationSaves } from './agent-persist'
import { beginTurnEdits, cancelTurnEdits, finishTurnEdits, startTurnEdits, type TurnEdits } from './turn-edits'
import { projectStore } from './project'
import { sceneStore } from './scene'
import { editorStateContext } from './agent-editor-state'
import { forgetHandEdits, startHandEdits, takeHandEdits, type HandEditsTaken } from './hand-edits'
import { bindTurn, draftScope, endTurn, holdScope, releaseScope, setDraftScope } from './pixel-scope'
import { dirOfThread, experimentOfThread, noteTurnStart, recapOf, takeRecap, threadInView, turnWasAway, useExperiments } from './experiments'

// --- chat model -------------------------------------------------------------

export type ToolStatus = 'running' | 'ok' | 'error'
export type PermissionState = 'pending' | AgentPermissionDecision

export interface ToolPermission {
  provider?: AgentProviderId
  requestId: string
  state: PermissionState
  /** The call goes to a connected service (PixelLab, ...): what it does and whether it spends credits. */
  connection?: AgentConnectionNotice
}

/** A sub-agent a reply started (its own steps are not followed). */
export interface SubAgent {
  id: string
  title: string
  state: AgentSubAgentState
}

export type ChatItem =
  /** `tags`: what the user tagged in it. `steer`: sent into a reply in progress; `sending` until Claude has read it. `review`: Foliage's check of other conversations, not the user's words. */
  | { kind: 'user'; id: string; text: string; steer?: 'sending' | 'read'; review?: { members: string[] }; tags?: AgentTag[] }
  /** Another conversation handed this to the reply in progress. */
  | { kind: 'relay'; id: string; from: { id: string; title: string }; text: string }
  /** Conversations that changed the same things (agent-together.ts); `id` is the group's, the same in each of them. */
  | {
      kind: 'together'
      id: string
      members: { id: string; title: string }[]
      things: string[]
      /** This conversation's replies that took part. */
      turns: string[]
      /** ready: waits for the user's "Check now"; off: nothing left to check. */
      state: 'working' | 'ready' | 'checking' | 'checked' | 'off'
      /** Only the user starts its check (automatic checks are off, or one failed). */
      manual: boolean
      check: { threadId: string; result: string | null } | null
    }
  | { kind: 'text'; id: string; text: string; provider?: AgentProviderId }
  | { kind: 'thinking'; id: string; text: string }
  | {
      kind: 'tool'
      id: string
      name: string
      toolKind: AgentToolKind
      title: string
      input: unknown
      status: ToolStatus
      output: string
      permission: ToolPermission | null
    }
  | {
      kind: 'notice'
      id: string
      tone: 'error' | 'info'
      text: string
    }
  | ReplyEnd

/**
 * The end of a reply that had a restore point saved before it: where "Undo
 * Claude's changes" lives (main/agent/checkpoints.ts).
 */
export interface ReplyEnd {
  /** Older records predate provider choice and belong to Claude. */
  provider?: AgentProviderId
  kind: 'reply-end'
  /** Local per-reply figures, independent of later provider and model switches. */
  metrics?: {
    model: string | null
    elapsed: number
    calls: number
    failures: number
    retried: number
    usage: AgentUsage | null
    /** The sub-agents it started, as they ended; missing when there were none. */
    subAgents?: SubAgent[]
  }
  id: string
  turnId: string
  /** Restore point saved before the reply. */
  before: string
  /** Saved after it, once the editor's own edits were written; null until then, or when that failed. */
  after: string | null
  /** Files the reply changed: null until known; -1 when saving after it failed (the undo then compares with the files as they are). */
  changed: number | null
  /** Set once undone: the restore point saved just before undoing, which brings the changes back. */
  redo: string | null
  /** The editor could not save after the reply (why), so no restore point was taken yet: "Try again". */
  blocked?: string | null
}

/** How a conversation works: each has its own; a new one starts with the last ones chosen. */
export interface ThreadSettings {
  permissionMode: AgentPermissionMode
  /** Provider model id/alias, or null for the provider default. */
  model: string | null
  /** Reasoning level, or null for the provider default. */
  effort: AgentEffort | null
}

/** A message waiting for the reply in progress to end. */
export interface QueuedMessage {
  id: string
  text: string
  /** What the user was looking at when they wrote it ("make this bigger" keeps its "this"). Null: what they look at when it is sent. */
  context: AgentEditorContext | null
  /** The pixel-art limit the message carried. */
  limit: PixelScope | null
  /** What the user tagged in it (shared/agent-tags.ts). */
  tags?: AgentTag[]
}

export interface AgentThread {
  id: string
  provider: AgentProviderId
  /** Exact text accepted in the switch dialog. Empty means start fresh. */
  pendingHandoff?: string
  /** Earlier messages stay visible but do not become automatic experiment or review context. */
  previousProviderEnd?: string
  /** Choices to restore when switching back within this conversation. */
  otherSettings?: ThreadSettings
  /** Derived from the first user message, until the user renames it. */
  title: string
  renamed: boolean
  settings: ThreadSettings
  items: ChatItem[]
  /** False for a conversation from an earlier run whose messages are not read from disk yet. */
  loaded: boolean
  /** The start of the last thing said in it. */
  preview: string
  /** Shown as a tab (working ones always are). Others are found in the list. */
  open: boolean
  /** When something last happened in it (ms since 1970). */
  updatedAt: number
  /** When the running reply started. */
  startedAt: number | null
  /** It finished (or stopped) while the user was looking at another one. */
  unread: boolean
  /** How its last reply ended; null: none yet in this run of the app. */
  outcome: 'completed' | 'interrupted' | 'error' | null
  /** The group it checks (agent-together.ts), for a check. */
  review: string | null
  /** A check that needs the user to choose: its question, until they answer. */
  question: string | null
  /** Messages sent by themselves, in order, as replies end. */
  queue: QueuedMessage[]
  /** The queue waits for the user: the last reply was stopped or failed. */
  queueHeld: boolean
  /** True from sending a message until its turn finishes. */
  running: boolean
  /** After the turn: until the editor saved and the restore point after it is taken (no other message starts meanwhile). */
  finishing: boolean
  /** Replies the user undid or brought back since the last message: told to Claude with the next one. */
  undoNotes: AgentUndoNote[]
  turnId: string | null
  sessionId: string | null
  /** Codex: the tools that session was started with (AgentResume). */
  sessionTools?: string
  /** Model reported by the provider for this session. */
  activeModel: string | null
  /** Sub-agents of the running reply, in the order they started. */
  subAgents: SubAgent[]
  /** Usage of the most recent turn, and running totals for the thread. */
  lastUsage: AgentUsage | null
  totalCostUsd: number
  totalTokens: number
  /** The provider session's totals (to go on with it after a restart). */
  sessionTotals: AgentSessionTotals | null
  /** The restore point saved before the running turn (null when none could be saved). */
  checkpoint: { turnId: string; id: string | null } | null
}

const withTags = (tags: AgentTag[] | undefined): { tags?: AgentTag[] } => (tags?.length ? { tags } : {})

let idCounter = 0
export const localId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`

/** The explicit preview is the only place that reads across provider boundaries. */
export function providerHandoff(thread: AgentThread): string {
  const lines: string[] = []
  for (let i = thread.items.length - 1; i >= 0 && lines.length < 6; i--) {
    const item = thread.items[i]!
    if (item.kind !== 'text' && (item.kind !== 'user' || item.review || item.steer === 'sending')) continue
    const text = item.text.trim()
    if (!text) continue
    lines.unshift((item.kind === 'user' ? 'User: ' : 'Assistant: ') + (text.length > 600 ? text.slice(0, 599) + '…' : text))
  }
  return lines.length ? ['Recent conversation for context. Follow the new request below.', ...lines].join('\n\n') : ''
}

export function currentProviderItems(thread: AgentThread): ChatItem[] {
  if (!thread.previousProviderEnd) return thread.items
  const index = thread.items.findLastIndex(item => item.id === thread.previousProviderEnd)
  return index < 0 ? [] : thread.items.slice(index + 1)
}

export const NEW_TITLE = 'New conversation'
export const DEFAULT_SETTINGS: ThreadSettings = { permissionMode: 'accept-edits', model: null, effort: null }

export function createThread(provider: AgentProviderId = 'claude', settings: ThreadSettings = DEFAULT_SETTINGS): AgentThread {
  return {
    id: localId('thread'),
    provider,
    title: NEW_TITLE,
    renamed: false,
    settings,
    items: [],
    loaded: true,
    preview: '',
    open: true,
    updatedAt: Date.now(),
    startedAt: null,
    unread: false,
    outcome: null,
    review: null,
    question: null,
    queue: [],
    queueHeld: false,
    running: false,
    finishing: false,
    undoNotes: [],
    turnId: null,
    sessionId: null,
    activeModel: null,
    subAgents: [],
    lastUsage: null,
    totalCostUsd: 0,
    totalTokens: 0,
    sessionTotals: null,
    checkpoint: null,
  }
}

function replaceItem(items: ChatItem[], index: number, item: ChatItem): ChatItem[] {
  const next = items.slice()
  next[index] = item
  return next
}

/** Index of the item with `id`, searching from the end (recent items change most). */
function findItem(items: ChatItem[], kind: ChatItem['kind'], id: string): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.kind === kind && item.id === id) return i
  }
  return -1
}

/** Waiting for the user's approval. */
export const needsApproval = (thread: AgentThread): boolean =>
  thread.running && thread.items.some((item) => item.kind === 'tool' && item.permission?.state === 'pending')

/** Nothing goes on after its reply. */
const endedSubAgent = (agent: SubAgent): SubAgent => agent.state === 'working' ? { ...agent, state: 'stopped' } : agent

function replyMetrics(thread: AgentThread, items: ChatItem[], usage: AgentUsage | null): NonNullable<ReplyEnd['metrics']> {
  const start = items.findLastIndex(item => item.kind === 'reply-end' || (item.kind === 'user' && !item.steer))
  let calls = 0, failures = 0, retried = 0
  const failed = new Set<string>()
  for (let i = start + 1; i < items.length; i++) {
    const row = items[i]
    if (row?.kind !== 'tool') continue
    calls++
    if (failed.delete(row.name)) retried++
    if (row.status === 'error') { failures++; failed.add(row.name) }
  }
  return { model: thread.activeModel ?? thread.settings.model, calls, failures, retried, usage,
    ...(thread.subAgents.length ? { subAgents: thread.subAgents.map(endedSubAgent) } : {}),
    elapsed: thread.startedAt === null ? usage?.durationMs ?? 0 : Math.max(0, Date.now() - thread.startedAt) }
}

/** Pure reducer: applies one agent event to a thread. Returns the same object when nothing changed. */
export function reduceThread(thread: AgentThread, event: AgentEvent): AgentThread {
  switch (event.type) {
    case 'turn-started':
      return { ...thread, running: true, subAgents: [], turnId: event.turnId, startedAt: thread.startedAt ?? Date.now() }

    case 'checkpoint':
      return {
        ...thread,
        checkpoint: { turnId: event.turnId, id: event.checkpointId },
        items: event.checkpointId ? thread.items : [...thread.items, {
          kind: 'notice', id: localId('notice'), tone: 'info',
          text: 'No restore point could be saved before this reply, so its changes can’t be undone from here.',
        }],
      }

    case 'session':
      return { ...thread, sessionId: event.sessionId, sessionTools: event.tools, activeModel: event.model ?? thread.activeModel }

    case 'steer': {
      const index = findItem(thread.items, 'user', event.id)
      const item = thread.items[index]
      if (item?.kind !== 'user') return thread
      if (event.state === 'read') return { ...thread, items: replaceItem(thread.items, index, { ...item, steer: 'read' }) }
      // Never read: it waits at the front of the queue instead.
      return {
        ...thread,
        items: thread.items.filter((_, i) => i !== index),
        queue: [{ id: item.id, text: item.text, context: null, limit: null, ...withTags(item.tags) }, ...thread.queue],
      }
    }

    case 'relay':
      return { ...thread, items: [...thread.items, { kind: 'relay', id: event.id, from: event.from, text: event.text }] }

    case 'together': {
      const turn = thread.turnId ?? (thread.items.findLast((i) => i.kind === 'reply-end') as ReplyEnd | undefined)?.turnId ?? null
      // Groups that met became one: its card takes over this one's.
      const index = thread.items.findIndex((i) => i.kind === 'together' && (i.id === event.group || i.state === 'working'))
      const known = thread.items[index]
      if (known?.kind !== 'together') return { ...thread, items: [...thread.items, togetherCard(event, turn)] }
      return { ...thread, items: replaceItem(thread.items, index, { ...known, id: event.group, members: event.members, things: event.things, turns: turn && !known.turns.includes(turn) ? [...known.turns, turn] : known.turns }) }
    }

    case 'notice':
      return { ...thread, items: [...thread.items, { kind: 'notice', id: localId('notice'), tone: event.tone, text: event.text }] }

    case 'text-delta':
    case 'thinking-delta': {
      if (!event.text) return thread
      const kind = event.type === 'text-delta' ? 'text' : 'thinking'
      const index = findItem(thread.items, kind, event.blockId)
      const existing = thread.items[index]
      if (existing && (existing.kind === 'text' || existing.kind === 'thinking')) {
        return {
          ...thread,
          items: replaceItem(thread.items, index, { ...existing, text: existing.text + event.text }),
        }
      }
      return { ...thread, items: [...thread.items, { kind, id: event.blockId, text: event.text, ...(kind === 'text' && thread.provider === 'codex' ? { provider: thread.provider } : {}) }] }
    }

    case 'tool-started': {
      const index = findItem(thread.items, 'tool', event.toolCallId)
      const existing = thread.items[index]
      const base = {
        kind: 'tool' as const,
        id: event.toolCallId,
        name: event.name,
        toolKind: event.kind,
        title: event.title,
        input: event.input,
      }
      if (existing && existing.kind === 'tool') {
        // A repeated start refines the call (e.g. input finished streaming).
        return { ...thread, items: replaceItem(thread.items, index, { ...existing, ...base }) }
      }
      return {
        ...thread,
        items: [...thread.items, { ...base, status: 'running', output: '', permission: null }],
      }
    }

    case 'tool-finished': {
      const index = findItem(thread.items, 'tool', event.toolCallId)
      const existing = thread.items[index]
      if (!existing || existing.kind !== 'tool') return thread
      return {
        ...thread,
        items: replaceItem(thread.items, index, {
          ...existing,
          status: event.ok ? 'ok' : 'error',
          output: event.output,
        }),
      }
    }

    case 'sub-agent': {
      const { id, title, state } = event
      const known = thread.subAgents.findIndex((a) => a.id === id)
      return { ...thread, subAgents: known < 0 ? [...thread.subAgents, { id, title, state }] : thread.subAgents.with(known, { id, title, state }) }
    }

    case 'permission-request': {
      const permission: ToolPermission = { requestId: event.requestId, state: 'pending', ...(thread.provider === 'codex' ? { provider: thread.provider } : {}), ...(event.connection ? { connection: event.connection } : {}) }
      const index = event.toolCallId ? findItem(thread.items, 'tool', event.toolCallId) : -1
      const existing = thread.items[index]
      if (existing && existing.kind === 'tool') {
        return { ...thread, items: replaceItem(thread.items, index, { ...existing, permission }) }
      }
      // The request can arrive before (or without) its tool-started event.
      return {
        ...thread,
        items: [
          ...thread.items,
          {
            kind: 'tool',
            id: event.toolCallId ?? `permission-${event.requestId}`,
            name: event.name,
            toolKind: event.kind,
            title: event.title,
            input: event.input,
            status: 'running',
            output: '',
            permission,
          },
        ],
      }
    }

    case 'permission-resolved': {
      const index = thread.items.findLastIndex(
        (item) => item.kind === 'tool' && item.permission?.requestId === event.requestId,
      )
      const existing = thread.items[index]
      if (!existing || existing.kind !== 'tool' || !existing.permission) return thread
      return {
        ...thread,
        items: replaceItem(thread.items, index, {
          ...existing,
          permission: { ...existing.permission, state: event.decision },
          // A denied call never produces a result of its own.
          status: event.decision === 'deny' && existing.status === 'running' ? 'error' : existing.status,
        }),
      }
    }

    case 'turn-finished': {
      // Anything still marked running did not complete.
      let items = thread.items.map((item) =>
        item.kind === 'tool' && item.status === 'running'
          ? {
              ...item,
              status: 'error' as const,
              permission:
                item.permission?.state === 'pending'
                  ? { ...item.permission, state: 'deny' as const }
                  : item.permission,
            }
          : item,
      )
      if (event.outcome === 'error') {
        items = [
          ...items,
          {
            kind: 'notice',
            id: localId('notice'),
            tone: 'error',
            text: event.error ?? 'The AI stopped unexpectedly.',
          },
        ]
      } else if (event.outcome === 'interrupted') {
        items = [...items, { kind: 'notice', id: localId('notice'), tone: 'info', text: 'Stopped.' }]
      }
      // Where "Undo Claude's changes" goes (shown once the reply turns out to have changed files).
      const before = thread.checkpoint?.turnId === event.turnId ? thread.checkpoint.id : null
      if (before) items = [...items, { kind: 'reply-end', id: localId('reply'), provider: thread.provider, turnId: event.turnId, before, after: null, changed: null, redo: null, metrics: replyMetrics(thread, items, event.usage) }]
      const usage = event.usage
      return {
        ...thread,
        checkpoint: null,
        items,
        running: false,
        subAgents: thread.subAgents.map(endedSubAgent),
        startedAt: null,
        outcome: event.outcome,
        updatedAt: Date.now(),
        // After a stop or an error the user decides what happens to the messages that wait.
        queueHeld: event.outcome !== 'completed' && thread.queue.length > 0,
        sessionTotals: event.totals ?? thread.sessionTotals,
        // Until the editor has saved and the restore point after the reply is taken (finishReply).
        finishing: true,
        turnId: null,
        lastUsage: usage,
        totalCostUsd: thread.totalCostUsd + (usage?.costUsd ?? 0),
        totalTokens: thread.totalTokens + (usage ? usage.inputTokens + usage.outputTokens : 0),
      }
    }
  }
}

// --- store ------------------------------------------------------------------

export interface AgentState {
  /** Installation status per provider; null until first loaded. */
  providers: AgentProviderStatus[] | null
  statusLoading: boolean
  /** Every conversation of the project, oldest first. */
  threads: AgentThread[]
  activeThreadId: string
  /** What a new conversation starts with: the last settings chosen. */
  defaults: ThreadSettings
  defaultProvider: AgentProviderId
  switchProvider(provider: AgentProviderId, shareContext: boolean): void
  clearHandoff(): void
  /** Conversations that changed the same things are checked together by themselves (agent-together.ts). */
  checkTogether: boolean
  /** Stop asks "Stop this reply?" first (Settings › AI accounts; on unless the user turned it off). */
  confirmStop: boolean
  /** The conversation whose Stop is waiting for the user's answer (StopConfirm.tsx). */
  stopAsk: string | null

  /** Codex is probed only on an explicit account check in Settings. */
  refreshStatus(refresh?: boolean, checkCodex?: boolean): Promise<void>
  /** Sends a message (default: in the active conversation). Resolves false if it was not accepted. */
  send(text: string, options?: { threadId?: string; context?: AgentEditorContext | null; limit?: PixelScope | null; review?: { members: string[] }; shown?: string; tags?: AgentTag[] }): Promise<boolean>
  /** Hands a message to the reply in progress: Claude reads it at its next step. Without a reply in progress it is sent. */
  steer(text: string, threadId?: string, tags?: AgentTag[]): Promise<boolean>
  /** Keeps a message until the reply in progress ends, then sends it. */
  enqueue(text: string, threadId?: string, tags?: AgentTag[]): void
  /** Takes a waiting message out of the queue (to edit or drop it). */
  takeQueued(threadId: string, id: string): QueuedMessage | null
  /** Moves a waiting message to another place in the queue. */
  moveQueued(threadId: string, id: string, to: number): void
  /** A waiting message now: into the reply in progress, or sent when there is none. */
  sendQueued(threadId: string, id: string): Promise<boolean>
  /** Goes on with a queue that waits for the user. */
  resumeQueue(threadId: string): Promise<void>
  /** Stops the reply in progress (default: the active conversation's), without asking. */
  interrupt(threadId?: string): Promise<void>
  /** The Stop buttons: asks first when `confirmStop` is on, otherwise stops. */
  requestStop(threadId?: string): Promise<void>
  /** Closes the question without stopping. */
  cancelStop(): void
  respondPermission(requestId: string, decision: AgentPermissionDecision, message?: string): void
  /** Starts a fresh conversation and makes it active. */
  newThread(): void
  selectThread(id: string): void
  /** Closes a conversation's tab; it stays in the list (an empty one goes). A working one stays. */
  closeThread(id: string): void
  renameThread(id: string, title: string): void
  /** Stops and forgets a conversation, on disk too. */
  deleteThread(id: string): void
  /** Settings of the active conversation, and of the ones started from now on. */
  setPermissionMode(mode: AgentPermissionMode): void
  setModel(model: string | null): void
  setEffort(effort: AgentEffort | null): void
  setCheckTogether(on: boolean): void
  setConfirmStop(on: boolean): void
  /** Conversations kept with the project (listed; their messages are read when shown). */
  addKept(list: AgentConversationInfo[]): void
  /** Forgets every conversation here, not on disk (used when the project changes). */
  reset(): void
  /** After a reply: saves the restore point after it, once the editor's own edits are written. */
  finishReply(threadId: string, turnId: string): Promise<void>
  /** Compare a completed reply with the current project without restoring files. */
  reviewReply(threadId: string, itemId: string): Promise<Result<ReplyReview>>
  /** What undoing a reply (or bringing its changes back, once undone) would change. */
  planReplyRestore(threadId: string, itemId: string): Promise<Result<AgentRestorePlan>>
  /**
   * Undoes a reply's changes to the project, or brings them back once undone,
   * as the user confirmed them (`confirmed`: the plan they saw, and the
   * conflicts they chose). `stale`: the files changed since; nothing was
   * written, review the new plan.
   */
  restoreReply(threadId: string, itemId: string, confirmed: { plan: AgentRestorePlan; include: string[] }): Promise<Result<{ stale: AgentRestorePlan } | { failed: string[] }>>
}

/**
 * Undo: the files the reply changed (before -> after) go back to "before"; any
 * that differ from "after" now were changed again since. Bringing them back:
 * the same files go to the restore point saved by the undo.
 */
export function replyRestoreRequest(item: ReplyEnd): AgentRestoreRequest {
  // Only the files Claude changed in this reply (main/agent/reply-ledger.ts).
  return item.redo
    ? { target: item.redo, from: item.before, to: item.after, expected: item.before, reply: item.turnId, redo: true }
    : { target: item.before, from: item.before, to: item.after, expected: item.after, reply: item.turnId }
}

/** A restore of a reply made in an experiment: its restore points are the copy's. */
function withExperiment(threadId: string, request: AgentRestoreRequest): AgentRestoreRequest {
  const experiment = experimentOfThread(threadId)
  return experiment ? { ...request, experiment: experiment.id } : request
}

/** Saves what the editor of the conversation's folder holds: this window's, or the hidden one's. */
async function flushFor(threadId: string): Promise<{ ok: boolean; unsaved: { what: string; path: string | null; error: string | null }[] }> {
  if (threadInView(threadId)) {
    return flushEditorSaves().catch((err: unknown) => ({
      ok: false, unsaved: [{ what: 'your work', path: null, error: err instanceof Error ? err.message : String(err) }],
    }))
  }
  const result = await bridge.invoke('experiments:flush', dirOfThread(threadId) ?? '').catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
  return result.ok ? { ok: true, unsaved: [] } : { ok: false, unsaved: [{ what: 'the experiment', path: null, error: result.error }] }
}

/** What the editor did during each reply (turn id), kept to send again when saving after it is retried. */
const replyReports = new Map<string, TurnEdits | null>()

/** Resolves once the conversation's last reply is saved (or after `ms`). */
function settled(threadId: string, ms = 30_000): Promise<void> {
  const busy = () => agentStore.getState().threads.some((t) => t.id === threadId && t.finishing)
  if (!busy()) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => { stop(); resolve() }, ms)
    const stop = agentStore.subscribe(() => {
      if (busy()) return
      clearTimeout(timer)
      stop()
      resolve()
    })
  })
}

/** What the user sees in the editor now, as told to Claude. */
function editorContext(): AgentEditorContext {
  const scene = sceneStore.getState()
  return {
    scenePath: scene.path,
    selection: scene.doc
      ? scene.selection.flatMap((id) => {
          const entity = findEntity(scene.doc!, id)
          return entity ? [{ id, name: entity.name }] : []
        })
      : [],
    board: boardContext(),
    pixel: pixelStudioContext(),
    character: characterEditorContext(),
    ...editorStateContext(),
  }
}

const PREFS_KEY = 'foliage.agent.prefs'
const CHECK_KEY = 'foliage.agent.check-together'

const STOP_KEY = 'foliage.agent.confirm-stop'
function loadConfirmStop(): boolean {
  try { return globalThis.localStorage?.getItem(STOP_KEY) !== '0' } catch { return true }
}

function loadCheckTogether(): boolean {
  try { return globalThis.localStorage?.getItem(CHECK_KEY) !== '0' } catch { return true }
}

/** Settings read back from storage: anything unknown becomes the default. */
export function parseSettings(value: unknown): ThreadSettings {
  const raw = value as Partial<Record<keyof ThreadSettings, unknown>> | null
  const mode = raw?.permissionMode
  return {
    permissionMode: mode === 'ask' || mode === 'accept-edits' || mode === 'auto' ? mode : DEFAULT_SETTINGS.permissionMode,
    model: typeof raw?.model === 'string' ? raw.model : null,
    effort: AGENT_EFFORTS.find((e) => e === raw?.effort) ?? null,
  }
}

interface ProviderPrefs {
  provider: AgentProviderId
  settings: Record<AgentProviderId, ThreadSettings>
}

function loadPrefs(): ProviderPrefs {
  let raw
  try { raw = JSON.parse(globalThis.localStorage?.getItem(PREFS_KEY) ?? 'null') } catch { /* use defaults */ }
  return {
    provider: raw?.provider === 'codex' ? 'codex' : 'claude',
    settings: {
      // Original preferences were a single Claude settings object.
      claude: parseSettings(raw?.settings?.claude ?? raw),
      codex: parseSettings(raw?.settings?.codex),
    },
  }
}

function savePrefs(prefs: ProviderPrefs): void {
  try { globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* best effort */ }
}

/** A conversation is called "Make Crate 3 look like...", without the tags' brackets. */
const withoutBrackets = (text: string, tags: readonly AgentTag[] | undefined): string =>
  (tags ?? []).reduce((t, tag) => t.replaceAll(tagText(tag.label), tag.label), text)

function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line || NEW_TITLE
}

const prefs = loadPrefs()
const initialDefaults = prefs.settings[prefs.provider]
const initialThread = createThread(prefs.provider, initialDefaults)

export const useAgentStore = create<AgentState>((set, get) => {
  const updateThread = (id: string, update: (thread: AgentThread) => AgentThread) => {
    set((state) => {
      const index = state.threads.findIndex((t) => t.id === id)
      const current = state.threads[index]
      if (!current) return state
      const next = update(current)
      if (next === current) return state
      const threads = state.threads.slice()
      threads[index] = next
      return { threads }
    })
  }

  const findReply = (threadId: string, itemId: string): ReplyEnd | null => {
    const item = get().threads.find((t) => t.id === threadId)?.items.find((i) => i.id === itemId)
    return item?.kind === 'reply-end' ? item : null
  }
  const updateReply = (threadId: string, itemId: string, patch: Partial<ReplyEnd>) =>
    updateThread(threadId, (t) => {
      const index = t.items.findIndex((i) => i.id === itemId && i.kind === 'reply-end')
      return index < 0 ? t : { ...t, items: replaceItem(t.items, index, { ...(t.items[index] as ReplyEnd), ...patch }) }
    })

  const threadOf = (id: string) => get().threads.find((t) => t.id === id)
  const setSettings = (patch: Partial<ThreadSettings>) => {
    const active = selectActiveThread(get())
    const settings = { ...active.settings, ...patch }
    updateThread(active.id, t => ({ ...t, settings }))
    prefs.settings[active.provider] = settings
    if (get().defaultProvider === active.provider) set({ defaults: settings })
    savePrefs(prefs)
  }
  /** Sends the next waiting message once the conversation is free. */
  const drain = async (threadId: string): Promise<void> => {
    const thread = threadOf(threadId)
    const next = thread?.queue[0]
    if (!thread || !next || thread.running || thread.finishing || thread.queueHeld) return
    updateThread(threadId, (t) => ({ ...t, queue: t.queue.filter((q) => q.id !== next.id) }))
    const sent = await get().send(next.text, { threadId, context: next.context, limit: next.limit, tags: next.tags })
    // Why is in the conversation; the message keeps its place until the user goes on.
    if (!sent && threadOf(threadId)) updateThread(threadId, (t) => ({ ...t, queue: [next, ...t.queue], queueHeld: true }))
  }

  return {
    providers: null,
    statusLoading: false,
    threads: [initialThread],
    activeThreadId: initialThread.id,
    defaults: initialDefaults,
    defaultProvider: prefs.provider,

    switchProvider(provider, shareContext) {
      const thread = selectActiveThread(get())
      if (provider === thread.provider || !thread.loaded || thread.running || thread.finishing || thread.queue.length) return
      const pendingHandoff = shareContext ? providerHandoff(thread) : ''
      const settings = thread.otherSettings ?? prefs.settings[provider]
      prefs.settings[thread.provider] = thread.settings
      prefs.settings[provider] = settings
      prefs.provider = provider
      forgetHandEdits(thread.id)
      takeRecap(thread.id)
      set(state => ({
        defaultProvider: provider, defaults: settings,
        threads: state.threads.map(t => t.id === thread.id ? {
          ...t, provider, pendingHandoff, previousProviderEnd: t.items.at(-1)?.id, settings, otherSettings: t.settings,
          sessionId: null, sessionTools: undefined, sessionTotals: null, activeModel: null, lastUsage: null, undoNotes: [],
          outcome: null, question: null,
        } : t),
      }))
      savePrefs(prefs)
    },

    clearHandoff() {
      updateThread(get().activeThreadId, t => !t.running && t.pendingHandoff ? { ...t, pendingHandoff: '' } : t)
    },
    checkTogether: loadCheckTogether(),
    confirmStop: loadConfirmStop(),
    stopAsk: null,

    async refreshStatus(refresh = false, checkCodex = false) {
      if (get().statusLoading) return
      set({ statusLoading: true })
      try {
        set({ providers: await bridge.invoke('agent:getStatus', refresh, checkCodex) })
      } finally {
        set({ statusLoading: false })
      }
    },

    async send(text, options = {}) {
      const trimmed = text.trim()
      const threadId = options.threadId ?? get().activeThreadId
      const thread = threadOf(threadId)
      if (!trimmed || !thread || !thread.loaded || thread.running || thread.finishing) return false
      const notice = (error: string) => {
        updateThread(threadId, (t) => ({ ...t, running: false, startedAt: null, items: [...t.items, { kind: 'notice', id: localId('notice'), tone: 'error', text: error }] }))
        return false
      }

      updateThread(threadId, (t) => ({ ...t, running: true, startedAt: Date.now(), open: true, question: null }))
      // An experiment's conversation works in its copy, which may be open in a hidden editor (store/experiments.ts).
      const experiment = experimentOfThread(threadId)
      const inView = threadInView(threadId)
      // The agent reads project files from disk, and the restore point saved before it works
      // must hold what the user sees: write every edit the editor still holds, or don't send.
      const saves = await flushFor(threadId)
      if (!saves.ok) {
        return notice(`${describeUnsaved(saves)} Your message wasn't sent: the assistant would work on files that don't match what you see. Fix that, then press Send again.`)
      }

      // Even switching away and back without sending must start with fresh grants.
      if (thread.pendingHandoff !== undefined) {
        try { await bridge.invoke('agent:disposeThread', threadId) }
        catch { return notice('Could not close the previous provider session. Try again.') }
        if (!threadOf(threadId)) return false
      }

      updateThread(threadId, (t) => ({
        ...t,
        title: !t.renamed && !t.items.some((i) => i.kind === 'user') ? titleFrom(options.shown ?? withoutBrackets(trimmed, options.tags)) : t.title,
        updatedAt: Date.now(),
        items: [...t.items, { kind: 'user', id: localId('user'), ...(options.review ? { text: `Check that ${options.review.members.map((m) => `“${m}”`).join(' and ')} fit together`, review: options.review } : { text: options.shown ?? trimmed }), ...withTags(options.tags) }],
      }))

      let hand: HandEditsTaken | null = null
      // "Claude may change: frames 4–11 · …": the limit the user kept on the message holds for the reply to it.
      const fromComposer = options.limit === undefined
      const limit = fromComposer ? draftScope(threadId) : (options.limit ?? null)
      const fail = (error: string) => {
        cancelTurnEdits(threadId)
        releaseScope(threadId)
        hand?.giveBack()
        return notice(error)
      }

      try {
        beginTurnEdits(threadId)
        const now = threadOf(threadId) ?? thread
        const undone = now.undoNotes
        // What the user changed by hand since this conversation's last message (none with its first).
        hand = takeHandEdits(threadId)
        holdScope(threadId, limit)
        // Moved into an experiment: a new session in the copy, told what was said before.
        const moved = takeRecap(threadId)
        const recap = now.pendingHandoff ?? moved
        noteTurnStart(threadId, inView)
        // As they are now: something tagged may have moved, been renamed or been deleted since.
        const tags = options.tags?.length ? await refreshTags(options.tags, inView) : []
        const result = await bridge.invoke('agent:send', {
          threadId,
          provider: thread.provider,
          text: recap ? `${recap}\n\n${trimmed}` : trimmed,
          ...now.settings,
          // A generated title can quote the very first request, outside the shared excerpt.
          title: now.previousProviderEnd ? titleFrom(withoutBrackets(trimmed, options.tags)) : now.title,
          ...(options.review ? { review: true } : {}),
          ...(experiment ? { experiment: experiment.id } : {}),
          // Main forgets conversations when the app restarts; the provider keeps the session.
          ...(now.sessionId && !recap ? { resume: { sessionId: now.sessionId, totals: now.sessionTotals,
            ...(now.provider === 'codex' ? { tools: now.sessionTools, recap: recapOf(currentProviderItems(thread), 'This goes on from a conversation that had other tools. What was said before:') } : {}) } } : {}),
          context: {
            // What the user looks at is told only when it is what this conversation works in.
            ...(options.context ?? (inView ? editorContext() : { scenePath: null, selection: [] })),
            // Claude is told which of its replies the user undid since (and which files are back).
            ...(undone.length ? { undone } : {}),
            ...(hand.lines.length ? { handEdits: hand.lines } : {}),
            ...(limit ? { pixelLimit: limit } : {}),
          },
          ...withTags(tags),
        })
        if (!result.ok) return fail(result.error)
        if (now.pendingHandoff !== undefined) updateThread(threadId, t => t.provider === now.provider && t.pendingHandoff === now.pendingHandoff ? { ...t, pendingHandoff: undefined } : t)
        if (limit && fromComposer) setDraftScope(threadId, null)
        if (undone.length) updateThread(threadId, (t) => ({ ...t, undoNotes: t.undoNotes.filter((n) => !undone.includes(n)) }))
        return true
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },

    async steer(text, threadId = get().activeThreadId, tags) {
      const trimmed = text.trim()
      const thread = threadOf(threadId)
      if (!trimmed || !thread?.loaded) return false
      if (thread.finishing) {
        // The reply just ended: it is the next message.
        await settled(threadId)
        return get().send(trimmed, { threadId, tags })
      }
      if (!thread.running) return get().send(trimmed, { threadId, tags })
      const id = crypto.randomUUID()
      const context: AgentEditorContext = threadInView(threadId) ? editorContext() : { scenePath: null, selection: [] }
      updateThread(threadId, (t) => ({ ...t, updatedAt: Date.now(), items: [...t.items, { kind: 'user', id, text: trimmed, steer: 'sending', ...withTags(tags) }] }))
      // Claude looks at the files next: they should hold what the user sees. A document that can't be saved is said with the next full message.
      await flushEditorSaves().catch(() => undefined)
      const hand = takeHandEdits(threadId)
      const now = tags?.length ? await refreshTags(tags, threadInView(threadId)) : []
      const result = await bridge.invoke('agent:steer', { threadId, id, text: trimmed, context: { ...context, ...(hand.lines.length ? { handEdits: hand.lines } : {}) }, ...withTags(now) })
        .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
      if (result.ok) return true
      // The reply ended meanwhile: the message is the next one.
      hand.giveBack()
      updateThread(threadId, (t) => ({ ...t, items: t.items.filter((i) => i.id !== id), queue: [{ id, text: trimmed, context, limit: null, ...withTags(tags) }, ...t.queue] }))
      void drain(threadId)
      return true
    },

    enqueue(text, threadId = get().activeThreadId, tags) {
      const trimmed = text.trim()
      const thread = threadOf(threadId)
      if (!trimmed || !thread?.loaded) return
      const limit = draftScope(threadId)
      if (limit) setDraftScope(threadId, null)
      updateThread(threadId, (t) => ({ ...t, updatedAt: Date.now(), queue: [...t.queue, { id: crypto.randomUUID(), text: trimmed, context: editorContext(), limit, ...withTags(tags) }] }))
      void drain(threadId)
    },

    takeQueued(threadId, id) {
      const message = threadOf(threadId)?.queue.find((q) => q.id === id) ?? null
      if (message) updateThread(threadId, (t) => {
        const queue = t.queue.filter((q) => q.id !== id)
        return { ...t, queue, queueHeld: t.queueHeld && queue.length > 0 }
      })
      return message
    },

    moveQueued(threadId, id, to) {
      updateThread(threadId, (t) => {
        const from = t.queue.findIndex((q) => q.id === id)
        if (from < 0 || from === to) return t
        const queue = t.queue.slice()
        const [message] = queue.splice(from, 1)
        queue.splice(Math.max(0, Math.min(to, queue.length)), 0, message!)
        return { ...t, queue }
      })
    },

    async sendQueued(threadId, id) {
      const thread = threadOf(threadId)
      if (thread?.running) {
        const message = thread.queue.find((q) => q.id === id)
        // A limit holds for a whole reply: such a message can't join one that has none.
        if (!message || message.limit) return false
        get().takeQueued(threadId, id)
        return get().steer(message.text, threadId, message.tags)
      }
      get().moveQueued(threadId, id, 0)
      await get().resumeQueue(threadId)
      return true
    },

    async resumeQueue(threadId) {
      updateThread(threadId, (t) => (t.queueHeld ? { ...t, queueHeld: false } : t))
      await drain(threadId)
    },

    async interrupt(threadId = get().activeThreadId) {
      if (get().stopAsk === threadId) set({ stopAsk: null })
      if (threadOf(threadId)?.running) await bridge.invoke('agent:interrupt', threadId)
    },

    async requestStop(threadId = get().activeThreadId) {
      if (!threadOf(threadId)?.running) return
      if (get().confirmStop) set({ stopAsk: threadId })
      else await get().interrupt(threadId)
    },

    cancelStop() {
      set({ stopAsk: null })
    },

    respondPermission(requestId, decision, message) {
      void bridge.invoke('agent:respondPermission', { requestId, decision, message })
    },

    newThread() {
      const { threads } = get()
      // Reuse an untouched conversation instead of piling up empty ones.
      const empty = threads.find((t) => t.provider === get().defaultProvider && t.loaded && !t.running && !t.finishing && t.items.length === 0 && t.queue.length === 0)
      if (empty) {
        // It moves to the end, as a new one would.
        set({ threads: [...threads.filter((t) => t !== empty), { ...empty, open: true }], activeThreadId: empty.id })
        return
      }
      const thread = createThread(get().defaultProvider, get().defaults)
      set({ threads: [...threads, thread], activeThreadId: thread.id })
    },

    selectThread(id) {
      const thread = threadOf(id)
      if (!thread) return
      updateThread(id, (t) => (t.open && !t.unread ? t : { ...t, open: true, unread: false }))
      set({ activeThreadId: id })
      if (thread.loaded) return
      void readConversation(id, parseSettings).then((kept) => updateThread(id, (t) => {
        if (t.loaded) return t
        if (kept) return { ...t, ...kept, id, open: true, unread: false, loaded: true }
        return { ...t, loaded: true, items: [{ kind: 'notice', id: localId('notice'), tone: 'error', text: 'This conversation could not be read from this computer.' }] }
      }))
    },

    closeThread(id) {
      const thread = threadOf(id)
      if (!thread || thread.running || thread.finishing) return
      const { threads, activeThreadId } = get()
      const tabs = threads.filter((t) => t.open || t.running)
      const index = tabs.findIndex((t) => t.id === id)
      const neighbour = tabs[index + 1] ?? tabs[index - 1]
      if (thread.loaded && thread.items.length === 0 && thread.queue.length === 0) {
        if (threads.length > 1 && neighbour) set({ threads: threads.filter((t) => t.id !== id) })
        else return
      } else updateThread(id, (t) => ({ ...t, open: false, unread: false }))
      if (activeThreadId !== id) return
      if (neighbour) get().selectThread(neighbour.id)
      else get().newThread()
    },

    renameThread(id, title) {
      const name = title.replace(/\s+/g, ' ').trim().slice(0, 80)
      if (name) updateThread(id, (t) => (t.title === name ? t : { ...t, title: name, renamed: true }))
    },

    deleteThread(id) {
      const { threads, activeThreadId } = get()
      if (!threads.some((t) => t.id === id)) return
      void bridge.invoke('agent:disposeThread', id)
      forgetHandEdits(id)
      cancelTurnEdits(id)
      forgetConversation(id)
      const tabs = threads.filter((t) => t.open || t.running || t.id === id)
      const index = tabs.findIndex((t) => t.id === id)
      const neighbour = tabs[index + 1] ?? tabs[index - 1]
      const remaining = threads.filter((t) => t.id !== id)
      if (activeThreadId !== id) return set({ threads: remaining })
      const fresh = neighbour ? null : createThread(get().defaultProvider, get().defaults)
      set({ threads: fresh ? [...remaining, fresh] : remaining, activeThreadId: (fresh ?? neighbour)!.id })
      get().selectThread((fresh ?? neighbour)!.id)
    },

    setPermissionMode: (permissionMode) => setSettings({ permissionMode }),
    setModel(model) {
      const active = selectActiveThread(get())
      const choice = selectProvider(get(), active.provider)?.models.find(m => m.id === (model ?? 'default'))
      const reset = active.provider === 'codex' && active.settings.effort && !choice?.efforts?.includes(active.settings.effort)
      setSettings(reset ? { model, effort: null } : { model })
    },
    setEffort: (effort) => setSettings({ effort }),
    setCheckTogether(checkTogether) {
      set({ checkTogether })
      try { globalThis.localStorage?.setItem(CHECK_KEY, checkTogether ? '1' : '0') } catch { /* best effort */ }
    },
    setConfirmStop(confirmStop) {
      set({ confirmStop })
      try { globalThis.localStorage?.setItem(STOP_KEY, confirmStop ? '1' : '0') } catch { /* best effort */ }
    },

    addKept(list) {
      const known = new Set(get().threads.map((t) => t.id))
      const kept = list.filter((c) => !known.has(c.id)).toSorted((a, b) => a.updatedAt - b.updatedAt)
        .map((c): AgentThread => ({ ...createThread(get().defaultProvider, get().defaults), id: c.id, title: c.title, preview: c.preview, open: c.open, updatedAt: c.updatedAt, loaded: false }))
      if (!kept.length) return
      const active = selectActiveThread(get())
      set({ threads: [...kept, ...get().threads] })
      // Where the user left off, unless they started something already.
      const last = kept.findLast((t) => t.open)
      if (last && active.items.length === 0 && !active.running) {
        set((state) => ({ threads: state.threads.filter((t) => t.id !== active.id) }))
        get().selectThread(last.id)
      }
    },

    reset() {
      for (const thread of get().threads) void bridge.invoke('agent:disposeThread', thread.id)
      forgetHandEdits()
      const thread = createThread(get().defaultProvider, get().defaults)
      set({ threads: [thread], activeThreadId: thread.id })
    },

    async finishReply(threadId, turnId) {
      // What the editor changed for Claude, and for the user by hand, during the reply (kept for a retry).
      let tracked = finishTurnEdits(threadId, turnId)
      // Its editor was (also) another one: every editor says which files it wrote for this reply.
      const away = turnWasAway(threadId)
      if (away) tracked = { ai: await bridge.invoke('experiments:replyWrites', turnId).catch(() => [] as string[]), user: [], others: [], actions: {} }
      if (tracked || !replyReports.has(turnId)) replyReports.set(turnId, tracked)
      while (replyReports.size > 100) replyReports.delete(replyReports.keys().next().value!)
      const report = replyReports.get(turnId) ?? null
      const item = get().threads.find((t) => t.id === threadId)?.items.findLast((i) => i.kind === 'reply-end' && i.turnId === turnId)
      let saving = false
      try {
        if (item?.kind !== 'reply-end') return
        // What Claude did through the editor (engine tools) is in the editor's stores until written.
        const saves = await flushFor(threadId)
        if (!saves.ok) {
          // The restore point after the reply must hold what the user sees: not taken until saving works.
          updateReply(threadId, item.id, { blocked: `${describeUnsaved(saves)} The undo point after this reply can't be saved until it is.` })
          return
        }
        saving = true
        const saved = await bridge.invoke('agent:saveCheckpoint', item.before, { turnId, ai: report?.ai ?? null, user: report?.user ?? [], others: report?.others ?? [], actions: report?.actions ?? {} })
        if (saved.ok && saved.value.changed && threadInView(threadId)) void saveHistoryPicture(saved.value.id)
        // Unknown (null) when it failed: the undo then compares with the files as they are.
        updateReply(threadId, item.id, saved.ok ? { after: saved.value.id, changed: saved.value.changed, blocked: null } : { changed: -1, blocked: null })
      } catch {
        if (item?.kind === 'reply-end') updateReply(threadId, item.id, { changed: -1 })
      } finally {
        // Main lets files be restored again (it is told by saving the restore point, or here).
        if (!saving) void bridge.invoke('agent:replyFinished', turnId)?.catch?.(() => undefined)
        updateThread(threadId, (t) => (t.finishing ? { ...t, finishing: false } : t))
        void drain(threadId)
      }
    },

    async reviewReply(threadId, itemId) {
      const item = findReply(threadId, itemId)
      if (!item?.after || item.redo) return { ok: false, error: 'The completed reply is no longer available to compare.' }
      const home = projectStore.getState().project?.path
      const request = withExperiment(threadId, replyRestoreRequest(item))
      const stillHere = () => home === projectStore.getState().project?.path && findReply(threadId, itemId) === item &&
        request.experiment === experimentOfThread(threadId)?.id
      try {
        // Include hand edits still waiting for the normal editor save.
        const saves = await flushFor(threadId)
        if (!saves.ok) return { ok: false, error: describeUnsaved(saves) }
        if (!stillHere()) return { ok: false, error: 'The project or reply changed. Open the review again.' }
        const result = await bridge.invoke('agent:reviewReply', request)
        return stillHere() ? result : { ok: false, error: 'The project or reply changed. Open the review again.' }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },

    async planReplyRestore(threadId, itemId) {
      const item = findReply(threadId, itemId)
      if (!item) return { ok: false, error: 'This reply is no longer in the conversation.' }
      // The preview must show the files as the user sees them.
      const saves = await flushFor(threadId)
      if (!saves.ok) return { ok: false, error: `${describeUnsaved(saves)} Fix that, then try again.` }
      try { return await bridge.invoke('agent:planRestore', withExperiment(threadId, replyRestoreRequest(item))) } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },

    async restoreReply(threadId, itemId, confirmed) {
      const item = findReply(threadId, itemId)
      if (!item) return { ok: false, error: 'This reply is no longer in the conversation.' }
      if (get().threads.some((t) => t.running || t.finishing)) return { ok: false, error: 'Claude is still working. Wait for it to finish, or press Stop, then try again.' }
      // Nothing the editor still holds may be written over the files put back, and none of it may be lost.
      const saves = await flushFor(threadId)
      if (!saves.ok) return { ok: false, error: `${describeUnsaved(saves)} Nothing was changed. Fix that, then try again.` }
      try {
        // Bound to what the user confirmed: if the files moved on since, nothing is written.
        const result = await bridge.invoke('agent:restore', withExperiment(threadId, { ...replyRestoreRequest(item), include: confirmed.include, seen: confirmed.plan.seen }))
        if (!result.ok) return result
        if (result.value.stale) return { ok: true, value: { stale: result.value.plan } }
        const { restored, failed, savedAs } = result.value
        updateReply(threadId, itemId, { redo: item.redo ? null : savedAs })
        // One side is gone: there is nothing left to check together.
        const undoneGroups = new Set(threadOf(threadId)?.items.flatMap((i) => (i.kind === 'together' && (i.state === 'working' || i.state === 'ready') && i.turns.includes(item.turnId) ? [i.id] : [])))
        if (undoneGroups.size) set((state) => ({ threads: state.threads.map((t) => ({ ...t, items: t.items.map((i) => (i.kind === 'together' && undoneGroups.has(i.id) ? { ...i, state: 'off' as const } : i)) })) }))
        // Told to Claude with the next message: which reply, and which files are as they were.
        if (restored.length) {
          updateThread(threadId, (t) => {
            const index = t.items.findIndex((i) => i.id === itemId)
            const reply = t.items.slice(0, index).filter((i) => i.kind === 'user').length || 1
            const note: AgentUndoNote = { reply, action: item.redo ? 'brought back' : 'undone', files: restored.slice(0, 40), ...(restored.length > 40 ? { more: restored.length - 40 } : {}) }
            return { ...t, undoNotes: [...t.undoNotes.filter((n) => n.reply !== reply), note] }
          })
        }
        return { ok: true, value: { failed } }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  }
})

/** Non-React access to the agent store. */
export const agentStore = useAgentStore

export const selectActiveThread = (state: AgentState): AgentThread =>
  state.threads.find((t) => t.id === state.activeThreadId) ?? state.threads[0]!

export const selectProvider = (state: AgentState, id: AgentProviderId = 'claude') =>
  state.providers?.find((p) => p.id === id) ?? null

// --- event intake -----------------------------------------------------------

/** Starts consuming agent events. Call once at startup; returns a function that stops it. */
export function startAgentEvents(): () => void {
  let queue: AgentEvent[] = []
  let scheduled = false
  // What the editor changes for Claude and for the user during each reply (store/turn-edits.ts).
  const stopTurnEdits = startTurnEdits()
  // What the user changes by hand between messages, told with the next one (store/hand-edits.ts).
  const stopHandEdits = startHandEdits()
  // Conversations that share work are checked together when done; hand edits reach the working ones (agent-together.ts).
  const stopTogether = startTogether()

  const flush = () => {
    scheduled = false
    const events = queue
    queue = []
    if (!events.length) return
    const finished = events.filter((e) => e.type === 'turn-finished')
    agentStore.setState((state) => {
      let threads = state.threads
      for (const event of events) {
        const index = threads.findIndex((t) => t.id === event.threadId)
        const current = threads[index]
        if (!current) continue
        let next = reduceThread(current, event)
        if (next === current) continue
        if (event.type === 'turn-finished' && event.threadId !== state.activeThreadId) next = { ...next, unread: true }
        if (threads === state.threads) threads = threads.slice()
        threads[index] = next
      }
      return threads === state.threads ? state : { threads }
    })
    for (const event of finished) if (event.type === 'turn-finished') void agentStore.getState().finishReply(event.threadId, event.turnId)
  }

  const unsubscribeEvents = bridge.on('agent:event', (event) => {
    // Right away (not on the next frame): the reply's first engine call may arrive before then.
    if (event.type === 'turn-started') bindTurn(event.threadId, event.turnId)
    else if (event.type === 'turn-finished') endTurn(event.turnId)
    else if (event.type === 'checkpoint' && event.checkpointId && threadInView(event.threadId)) void saveHistoryPicture(event.checkpointId)
    queue.push(event)
    if (scheduled) return
    scheduled = true
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
    else setTimeout(flush, 0)
  })

  // Conversations belong to a project folder: the ones of the project that opens are kept on this computer.
  const saves = startConversationSaves(agentStore)
  // The game's, also while one of its experiments is in view (store/experiments.ts).
  const unsubscribeProject = useExperiments.subscribe((state, previous) => {
    const path = state.home
    if (path === previous.home) return
    saves.leave()
    agentStore.getState().reset()
    if (!path) return
    void bridge.invoke('agent:listConversations').then((list) => {
      if (useExperiments.getState().home !== path) return
      saves.enter(path)
      agentStore.getState().addKept(list)
      // Messages still being written come back (panels/agent/lib/draft-keep.ts).
      window.dispatchEvent(new Event('foliage:conversations-listed'))
    }).catch(() => saves.enter(path))
  })

  return () => {
    unsubscribeEvents()
    unsubscribeProject()
    saves.stop()
    stopTurnEdits()
    stopHandEdits()
    stopTogether()
  }
}
