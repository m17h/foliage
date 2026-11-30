/**
 * Agent store: conversations with coding agents.
 *
 * The main process streams normalized `AgentEvent`s (see `@shared/agent`);
 * `reduceThread` folds them into an ordered list of chat items that the agent
 * panel renders. Events are buffered and applied once per animation frame so
 * fast token streams cost one render per frame, not one per token.
 */
import { create } from 'zustand'
import type {
  AgentEvent,
  AgentPermissionDecision,
  AgentPermissionMode,
  AgentProviderId,
  AgentProviderStatus,
  AgentRestorePlan,
  AgentRestoreRequest,
  AgentToolKind,
  AgentUndoNote,
  AgentUsage,
} from '@shared/agent'
import type { Result } from '@shared/project'
import type { AgentConnectionNotice } from '@shared/connections'
import { findEntity } from '@shared/scene-ops'
import { bridge } from '@/lib/bridge'
import { pixelStudioContext } from '@/panels/pixel/agent-context'
import { characterEditorContext } from '@/panels/character/agent-context'
import { boardContext } from './boards'
import { describeUnsaved, flushEditorSaves } from './flush-editor'
import { beginTurnEdits, cancelTurnEdits, finishTurnEdits, startTurnEdits, type TurnEdits } from './turn-edits'
import { projectStore } from './project'
import { sceneStore } from './scene'
import { editorStateContext } from './agent-editor-state'
import { forgetHandEdits, startHandEdits, takeHandEdits, type HandEditsTaken } from './hand-edits'
import { bindTurn, draftScope, endTurn, holdScope, releaseScope, setDraftScope } from './pixel-scope'

// --- chat model -------------------------------------------------------------

export type ToolStatus = 'running' | 'ok' | 'error'
export type PermissionState = 'pending' | AgentPermissionDecision

export interface ToolPermission {
  requestId: string
  state: PermissionState
  /** The call goes to a connected service (PixelLab, ...): what it does and whether it spends credits. */
  connection?: AgentConnectionNotice
}

export type ChatItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'text'; id: string; text: string }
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
  kind: 'reply-end'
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

export interface AgentThread {
  id: string
  provider: AgentProviderId
  /** Derived from the first user message. */
  title: string
  items: ChatItem[]
  /** True from sending a message until its turn finishes. */
  running: boolean
  /** After the turn: until the editor saved and the restore point after it is taken (no other message starts meanwhile). */
  finishing: boolean
  /** Replies the user undid or brought back since the last message: told to Claude with the next one. */
  undoNotes: AgentUndoNote[]
  turnId: string | null
  sessionId: string | null
  /** Model reported by the provider for this session. */
  activeModel: string | null
  /** Usage of the most recent turn, and running totals for the thread. */
  lastUsage: AgentUsage | null
  totalCostUsd: number
  totalTokens: number
  /** The restore point saved before the running turn (null when none could be saved). */
  checkpoint: { turnId: string; id: string | null } | null
}

let idCounter = 0
const localId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`

export function createThread(provider: AgentProviderId = 'claude'): AgentThread {
  return {
    id: localId('thread'),
    provider,
    title: 'New conversation',
    items: [],
    running: false,
    finishing: false,
    undoNotes: [],
    turnId: null,
    sessionId: null,
    activeModel: null,
    lastUsage: null,
    totalCostUsd: 0,
    totalTokens: 0,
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

/** Pure reducer: applies one agent event to a thread. Returns the same object when nothing changed. */
export function reduceThread(thread: AgentThread, event: AgentEvent): AgentThread {
  switch (event.type) {
    case 'turn-started':
      return { ...thread, running: true, turnId: event.turnId }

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
      return { ...thread, sessionId: event.sessionId, activeModel: event.model ?? thread.activeModel }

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
      return { ...thread, items: [...thread.items, { kind, id: event.blockId, text: event.text }] }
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

    case 'permission-request': {
      const permission: ToolPermission = { requestId: event.requestId, state: 'pending', ...(event.connection ? { connection: event.connection } : {}) }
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
      if (before) items = [...items, { kind: 'reply-end', id: localId('reply'), turnId: event.turnId, before, after: null, changed: null, redo: null }]
      const usage = event.usage
      return {
        ...thread,
        checkpoint: null,
        items,
        running: false,
        // Until the editor has saved and the restore point after the reply is taken (finishReply).
        finishing: true,
        turnId: null,
        lastUsage: usage ?? thread.lastUsage,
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
  threads: AgentThread[]
  activeThreadId: string
  permissionMode: AgentPermissionMode
  /** Provider model id/alias, or null for the provider default. */
  model: string | null

  /** Claude Code's installation (`refresh`: check it again now, not the answer kept for the session). */
  refreshStatus(refresh?: boolean): Promise<void>
  /** Sends a message in the active thread. Resolves false if it was not accepted. */
  send(text: string): Promise<boolean>
  interrupt(): Promise<void>
  respondPermission(requestId: string, decision: AgentPermissionDecision, message?: string): void
  /** Starts a fresh conversation and makes it active. */
  newThread(): void
  selectThread(id: string): void
  closeThread(id: string): void
  setPermissionMode(mode: AgentPermissionMode): void
  setModel(model: string | null): void
  /** Drops every conversation (used when the project changes). */
  reset(): void
  /** After a reply: saves the restore point after it, once the editor's own edits are written. */
  finishReply(threadId: string, turnId: string): Promise<void>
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

/** What the editor did during each reply (turn id), kept to send again when saving after it is retried. */
const replyReports = new Map<string, TurnEdits | null>()

/** Resolves once no conversation is finishing a reply (or after `ms`). */
function noneFinishing(ms = 30_000): Promise<void> {
  const busy = () => agentStore.getState().threads.some((t) => t.finishing)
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

const PREFS_KEY = 'foliage.agent.prefs'

function loadPrefs(): { permissionMode: AgentPermissionMode; model: string | null } {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PREFS_KEY) ?? 'null') as {
      permissionMode?: unknown
      model?: unknown
    } | null
    const mode = raw?.permissionMode
    return {
      permissionMode: mode === 'ask' || mode === 'accept-edits' || mode === 'auto' ? mode : 'accept-edits',
      model: typeof raw?.model === 'string' ? raw.model : null,
    }
  } catch {
    return { permissionMode: 'accept-edits', model: null }
  }
}

function savePrefs(state: Pick<AgentState, 'permissionMode' | 'model'>): void {
  try {
    globalThis.localStorage?.setItem(
      PREFS_KEY,
      JSON.stringify({ permissionMode: state.permissionMode, model: state.model }),
    )
  } catch {
    // Preferences are best effort.
  }
}

function titleFrom(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line || 'New conversation'
}

const initialThread = createThread()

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

  return {
    providers: null,
    statusLoading: false,
    threads: [initialThread],
    activeThreadId: initialThread.id,
    ...loadPrefs(),

    async refreshStatus(refresh = false) {
      if (get().statusLoading) return
      set({ statusLoading: true })
      try {
        set({ providers: await bridge.invoke('agent:getStatus', refresh) })
      } finally {
        set({ statusLoading: false })
      }
    },

    async send(text) {
      const trimmed = text.trim()
      const state = get()
      const thread = state.threads.find((t) => t.id === state.activeThreadId)
      if (!trimmed || !thread || thread.running || thread.finishing) return false
      const notice = (error: string) => {
        updateThread(thread.id, (t) => ({ ...t, running: false, items: [...t.items, { kind: 'notice', id: localId('notice'), tone: 'error', text: error }] }))
        return false
      }
      // One reply changes the project at a time.
      if (state.threads.some((t) => t.id !== thread.id && t.running)) {
        return notice('Claude is working in another conversation. Wait for it to finish (or stop it there), then send again.')
      }

      updateThread(thread.id, (t) => ({ ...t, running: true }))
      // Another conversation's reply is still being saved: wait for it.
      await noneFinishing()
      // The agent reads project files from disk, and the restore point saved before it works
      // must hold what the user sees: write every edit the editor still holds, or don't send.
      const saves = await flushEditorSaves().catch((err: unknown) => ({ ok: false, unsaved: [{ what: 'your work', path: null, error: err instanceof Error ? err.message : String(err) }] }))
      if (!saves.ok) {
        return notice(`${describeUnsaved(saves)} Your message wasn't sent: Claude would work on files that don't match what you see. Fix that, then press Send again.`)
      }

      updateThread(thread.id, (t) => ({
        ...t,
        title: t.items.length === 0 ? titleFrom(trimmed) : t.title,
        items: [...t.items, { kind: 'user', id: localId('user'), text: trimmed }],
      }))

      let hand: HandEditsTaken | null = null
      // "Claude may change: frames 4–11 · …": the limit the user kept on the message holds for the reply to it.
      const limit = draftScope(thread.id)
      const fail = (error: string) => {
        cancelTurnEdits(thread.id)
        releaseScope(thread.id)
        hand?.giveBack()
        return notice(error)
      }

      try {
        beginTurnEdits(thread.id)
        const undone = get().threads.find((t) => t.id === thread.id)?.undoNotes ?? []
        // What the user changed by hand since this conversation's last message (none with its first).
        hand = takeHandEdits(thread.id)
        const scene = sceneStore.getState()
        holdScope(thread.id, limit)
        const result = await bridge.invoke('agent:send', {
          threadId: thread.id,
          provider: thread.provider,
          text: trimmed,
          permissionMode: get().permissionMode,
          model: get().model,
          context: {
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
            // Claude is told which of its replies the user undid since (and which files are back).
            ...(undone.length ? { undone } : {}),
            ...(hand.lines.length ? { handEdits: hand.lines } : {}),
            ...(limit ? { pixelLimit: limit } : {}),
          },
        })
        if (!result.ok) return fail(result.error)
        if (limit) setDraftScope(thread.id, null)
        if (undone.length) updateThread(thread.id, (t) => ({ ...t, undoNotes: t.undoNotes.filter((n) => !undone.includes(n)) }))
        return true
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },

    async interrupt() {
      const { activeThreadId, threads } = get()
      if (threads.find((t) => t.id === activeThreadId)?.running) {
        await bridge.invoke('agent:interrupt', activeThreadId)
      }
    },

    respondPermission(requestId, decision, message) {
      void bridge.invoke('agent:respondPermission', { requestId, decision, message })
    },

    newThread() {
      const { threads, activeThreadId } = get()
      const active = threads.find((t) => t.id === activeThreadId)
      // Reuse an untouched conversation instead of piling up empty ones.
      if (active && active.items.length === 0) return
      const thread = createThread()
      set({ threads: [...threads, thread], activeThreadId: thread.id })
    },

    selectThread(id) {
      if (get().threads.some((t) => t.id === id)) set({ activeThreadId: id })
    },

    closeThread(id) {
      const { threads, activeThreadId } = get()
      if (!threads.some((t) => t.id === id)) return
      void bridge.invoke('agent:disposeThread', id)
      forgetHandEdits(id)
      let remaining = threads.filter((t) => t.id !== id)
      if (remaining.length === 0) remaining = [createThread()]
      set({
        threads: remaining,
        activeThreadId:
          activeThreadId === id ? remaining[remaining.length - 1]!.id : activeThreadId,
      })
    },

    setPermissionMode(permissionMode) {
      set({ permissionMode })
      savePrefs(get())
    },

    setModel(model) {
      set({ model })
      savePrefs(get())
    },

    reset() {
      for (const thread of get().threads) void bridge.invoke('agent:disposeThread', thread.id)
      forgetHandEdits()
      const thread = createThread()
      set({ threads: [thread], activeThreadId: thread.id })
    },

    async finishReply(threadId, turnId) {
      // What the editor changed for Claude, and for the user by hand, during the reply (kept for a retry).
      const tracked = finishTurnEdits(threadId, turnId)
      if (tracked || !replyReports.has(turnId)) replyReports.set(turnId, tracked)
      while (replyReports.size > 100) replyReports.delete(replyReports.keys().next().value!)
      const report = replyReports.get(turnId) ?? null
      const item = get().threads.find((t) => t.id === threadId)?.items.findLast((i) => i.kind === 'reply-end' && i.turnId === turnId)
      let saving = false
      try {
        if (item?.kind !== 'reply-end') return
        // What Claude did through the editor (engine tools) is in the editor's stores until written.
        const saves = await flushEditorSaves()
        if (!saves.ok) {
          // The restore point after the reply must hold what the user sees: not taken until saving works.
          updateReply(threadId, item.id, { blocked: `${describeUnsaved(saves)} The undo point after this reply can't be saved until it is.` })
          return
        }
        saving = true
        const saved = await bridge.invoke('agent:saveCheckpoint', item.before, { turnId, ai: report?.ai ?? null, user: report?.user ?? [], actions: report?.actions ?? {} })
        // Unknown (null) when it failed: the undo then compares with the files as they are.
        updateReply(threadId, item.id, saved.ok ? { after: saved.value.id, changed: saved.value.changed, blocked: null } : { changed: -1, blocked: null })
      } catch {
        if (item?.kind === 'reply-end') updateReply(threadId, item.id, { changed: -1 })
      } finally {
        // Main holds other conversations until then (it is told by saving the restore point, or here).
        if (!saving) void bridge.invoke('agent:replyFinished', turnId)?.catch?.(() => undefined)
        updateThread(threadId, (t) => (t.finishing ? { ...t, finishing: false } : t))
      }
    },

    async planReplyRestore(threadId, itemId) {
      const item = findReply(threadId, itemId)
      if (!item) return { ok: false, error: 'This reply is no longer in the conversation.' }
      // The preview must show the files as the user sees them.
      const saves = await flushEditorSaves()
      if (!saves.ok) return { ok: false, error: `${describeUnsaved(saves)} Fix that, then try again.` }
      try { return await bridge.invoke('agent:planRestore', replyRestoreRequest(item)) } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },

    async restoreReply(threadId, itemId, confirmed) {
      const item = findReply(threadId, itemId)
      if (!item) return { ok: false, error: 'This reply is no longer in the conversation.' }
      if (get().threads.some((t) => t.running || t.finishing)) return { ok: false, error: 'Claude is still working. Wait for it to finish, or press Stop, then try again.' }
      // Nothing the editor still holds may be written over the files put back, and none of it may be lost.
      const saves = await flushEditorSaves()
      if (!saves.ok) return { ok: false, error: `${describeUnsaved(saves)} Nothing was changed. Fix that, then try again.` }
      try {
        // Bound to what the user confirmed: if the files moved on since, nothing is written.
        const result = await bridge.invoke('agent:restore', { ...replyRestoreRequest(item), include: confirmed.include, seen: confirmed.plan.seen })
        if (!result.ok) return result
        if (result.value.stale) return { ok: true, value: { stale: result.value.plan } }
        const { restored, failed, savedAs } = result.value
        updateReply(threadId, itemId, { redo: item.redo ? null : savedAs })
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
        const next = reduceThread(current, event)
        if (next === current) continue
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
    queue.push(event)
    if (scheduled) return
    scheduled = true
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
    else setTimeout(flush, 0)
  })

  // Conversations belong to a project folder; start clean when it changes.
  const unsubscribeProject = projectStore.subscribe((state, previous) => {
    if (state.project?.path !== previous.project?.path) agentStore.getState().reset()
  })

  return () => {
    unsubscribeEvents()
    unsubscribeProject()
    stopTurnEdits()
    stopHandEdits()
  }
}
