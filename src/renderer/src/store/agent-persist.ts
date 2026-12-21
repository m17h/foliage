/**
 * Keeps the project's conversations on this computer, so they are there again
 * after a restart (main/agent/conversation-store.ts writes them).
 *
 * A conversation is saved shortly after it changed (less often while Claude
 * works, its text changes all the time; at once when a reply ends). Long tool inputs and outputs are cut;
 * what was said, what waits in the queue, its settings and the place to undo
 * each reply are kept whole. One that was working when the app closed comes
 * back stopped, its changes still undoable.
 *
 * Only listed at first: its messages are read when it is shown.
 */
import { inputCache, type AgentConversationRecord } from '@shared/agent'
import { parseTags, withoutPictures } from '@shared/agent-tags'
import { bridge } from '@/lib/bridge'
import type { AgentState, AgentThread, ChatItem, QueuedMessage } from './agent'

const SAVE_MS = 800
const SAVE_WORKING_MS = 5000
const MAX_OUTPUT = 4000
const MAX_INPUT = 6000
/** Older messages than this many are not kept. */
const MAX_ITEMS = 4000

const oneLine = (text: string) => text.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim()

/** The start of the last thing said in the conversation. */
export function previewOf(items: readonly ChatItem[]): string {
  const last = items.findLast((i) => (i.kind === 'text' || i.kind === 'user') && i.text.trim() !== '')
  return last && 'text' in last ? oneLine(last.text.slice(0, 400)).slice(0, 160) : ''
}

/** Long strings inside a tool's input are cut, its shape stays (titles and details read it). */
function trimInput(input: unknown): unknown {
  let text: string
  try { text = JSON.stringify(input) ?? 'null' } catch { return null }
  if (text.length <= MAX_INPUT) return input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const entries = Object.entries(input as Record<string, unknown>)
  const each = Math.max(200, Math.floor(MAX_INPUT / Math.max(1, entries.length)))
  return Object.fromEntries(entries.slice(0, 40).map(([key, value]) => {
    if (typeof value === 'string') return [key, value.length > each ? `${value.slice(0, each)}…` : value]
    let size = 0
    try { size = JSON.stringify(value)?.length ?? 0 } catch { size = Infinity }
    return [key, size > each ? '…' : value]
  }))
}

function trimItem(item: ChatItem): ChatItem {
  // A sent message keeps what was tagged, not the pictures (one not read yet goes out again after a restart).
  if (item.kind === 'user' && item.tags && item.steer !== 'sending') return { ...item, tags: withoutPictures(item.tags) }
  if (item.kind !== 'tool') return item
  return { ...item, input: trimInput(item.input), output: item.output.length > MAX_OUTPUT ? `${item.output.slice(0, MAX_OUTPUT)}…` : item.output }
}

type Kept = Pick<AgentThread, 'provider' | 'otherSettings' | 'previousProviderEnd' | 'pendingHandoff' | 'review' | 'question' | 'title' | 'renamed' | 'settings' | 'items' | 'queue' | 'queueHeld' | 'undoNotes' | 'sessionId' | 'sessionTools' | 'sessionTotals' | 'activeModel' | 'lastUsage' | 'totalCostUsd' | 'totalTokens' | 'updatedAt' | 'preview'>

/** The conversation as kept. */
export function toRecord(thread: AgentThread): AgentConversationRecord {
  const { title, renamed, review, question, settings, queue, queueHeld, undoNotes, sessionId, sessionTools, sessionTotals, activeModel, lastUsage, totalCostUsd, totalTokens } = thread
  return {
    id: thread.id, title, updatedAt: thread.updatedAt, open: thread.open, preview: previewOf(thread.items),
    data: {
      version: 1, provider: thread.provider,
      previousProviderEnd: thread.previousProviderEnd, otherSettings: thread.otherSettings,
      pendingHandoff: thread.pendingHandoff,
      renamed, review, question, settings, queue, queueHeld, undoNotes, sessionId, sessionTools, sessionTotals, activeModel, lastUsage, totalCostUsd, totalTokens,
      // Set while a reply runs: if the app closes now, its changes can still be undone.
      working: thread.running ? { turnId: thread.turnId, checkpoint: thread.checkpoint } : null,
      items: thread.items.slice(-MAX_ITEMS).map(trimItem),
    },
  }
}

const keptTags = (value: unknown) => {
  const tags = parseTags(value)
  return tags.length ? { tags } : {}
}

const KINDS = new Set<ChatItem['kind']>(['user', 'text', 'thinking', 'tool', 'notice', 'reply-end', 'relay', 'together'])
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function readItem(value: unknown): ChatItem | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !KINDS.has(value.kind as ChatItem['kind'])) return null
  if (value.kind === 'tool') {
    if (typeof value.name !== 'string' || typeof value.title !== 'string') return null
    const item = { ...value, output: typeof value.output === 'string' ? value.output : '' } as Extract<ChatItem, { kind: 'tool' }>
    // Nothing runs or waits for an answer any more.
    return {
      ...item,
      status: item.status === 'ok' ? 'ok' : 'error',
      permission: item.permission ? { ...item.permission, state: item.permission.state === 'pending' ? 'deny' : item.permission.state } : null,
    }
  }
  if (value.kind === 'reply-end') return typeof value.turnId === 'string' && typeof value.before === 'string' ? (value as unknown as ChatItem) : null
  if (value.kind === 'together') {
    if (!Array.isArray(value.members) || !Array.isArray(value.things) || !Array.isArray(value.turns)) return null
    const item = value as unknown as Extract<ChatItem, { kind: 'together' }>
    // Nothing is checked by itself after a restart: the card has a button.
    return item.state === 'working' || item.state === 'checking' ? { ...item, state: 'ready', manual: true, check: null } : item
  }
  if (typeof value.text !== 'string' || (value.kind === 'relay' && !isRecord(value.from))) return null
  if (value.kind === 'user' && value.tags !== undefined) {
    const { tags: _tags, ...item } = value
    return { ...item, ...keptTags(value.tags) } as unknown as ChatItem
  }
  return value as unknown as ChatItem
}

/** A kept conversation read back; null when it is not one. `settings` reads its settings (store/agent.ts `parseSettings`). */
export function fromRecord(record: AgentConversationRecord, settings: (value: unknown) => AgentThread['settings']): Kept | null {
  const d = record.data
  if (!isRecord(d) || !Array.isArray(d.items)) return null
  const provider = d.provider === 'codex' ? 'codex' : 'claude'
  let items = d.items.map(readItem).filter((i) => i !== null)
  const queue = (Array.isArray(d.queue) ? d.queue : []).filter((q): q is QueuedMessage => isRecord(q) && typeof q.id === 'string' && typeof q.text === 'string')
    .map((q) => ({ id: q.id, text: q.text, context: q.context ?? null, limit: q.limit ?? null, ...keptTags(q.tags) }))
  // A message Claude had not read when the app closed waits again.
  const unread = items.filter((i) => i.kind === 'user' && i.steer === 'sending') as Extract<ChatItem, { kind: 'user' }>[]
  items = items.filter((i) => !(i.kind === 'user' && i.steer === 'sending'))
  queue.unshift(...unread.map((i) => ({ id: i.id, text: i.text, context: null, limit: null, ...(i.tags ? { tags: i.tags } : {}) })))
  if (isRecord(d.working)) {
    items.push({ kind: 'notice', id: `closed-${record.updatedAt}`, tone: 'info', text: (provider === 'codex' ? 'Codex' : 'Claude') + ' was stopped when the project closed.' })
    const { turnId, checkpoint } = d.working as { turnId?: unknown; checkpoint?: { id?: unknown } | null }
    if (typeof turnId === 'string' && typeof checkpoint?.id === 'string') {
      // -1: what it changed is compared with the files as they are.
      items.push({ kind: 'reply-end', id: `reply-${turnId}`, provider, turnId, before: checkpoint.id, after: null, changed: -1, redo: null })
    }
  }
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    previousProviderEnd: typeof d.previousProviderEnd === 'string' ? d.previousProviderEnd : undefined,
    otherSettings: isRecord(d.otherSettings) ? settings(d.otherSettings) : undefined,
    pendingHandoff: typeof d.pendingHandoff === 'string' && d.pendingHandoff.length <= 4000 && !d.sessionId ? d.pendingHandoff : undefined,
    provider, title: record.title, renamed: d.renamed === true, review: typeof d.review === 'string' ? d.review : null, question: typeof d.question === 'string' ? d.question : null, settings: settings(d.settings), items, queue,
    // Nothing is sent by itself after a restart.
    queueHeld: queue.length > 0,
    undoNotes: Array.isArray(d.undoNotes) ? (d.undoNotes as AgentThread['undoNotes']) : [],
    sessionId: typeof d.sessionId === 'string' ? d.sessionId : null,
    sessionTools: typeof d.sessionTools === 'string' ? d.sessionTools : undefined,
    sessionTotals: isRecord(d.sessionTotals) ? {
      input: number(d.sessionTotals.input), output: number(d.sessionTotals.output), cost: number(d.sessionTotals.cost),
      ...inputCache(number(d.sessionTotals.input), d.sessionTotals.cacheReadInputTokens, d.sessionTotals.cacheCreationInputTokens),
    } : null,
    activeModel: typeof d.activeModel === 'string' ? d.activeModel : null,
    lastUsage: isRecord(d.lastUsage) ? (d.lastUsage as unknown as AgentThread['lastUsage']) : null,
    totalCostUsd: number(d.totalCostUsd), totalTokens: number(d.totalTokens), updatedAt: record.updatedAt, preview: previewOf(items),
  }
}

export async function readConversation(id: string, settings: (value: unknown) => AgentThread['settings']): Promise<Kept | null> {
  try {
    const record = await bridge.invoke('agent:readConversation', id)
    return record ? fromRecord(record, settings) : null
  } catch { return null }
}

/** The project whose conversations are saved now (null: none, or its list is still being read). */
let project: string | null = null
const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; due: number }>()
const pendingWrites = new Set<Promise<unknown>>()
let flushNow: () => void = () => undefined

/** Deletes a conversation from this computer. */
export function forgetConversation(id: string): void {
  clearTimeout(timers.get(id)?.timer)
  timers.delete(id)
  if (project) void bridge.invoke('agent:deleteConversation', project, id)?.catch?.(() => undefined)
}

/** Writes what is not kept yet and waits for it (the window is closing). */
export async function flushConversations(): Promise<void> {
  flushNow()
  await Promise.allSettled(pendingWrites)
}

const worthKeeping = (t: AgentThread) => t.loaded && (t.items.length > 0 || t.queue.length > 0)

/** Follows the store and saves conversations as they change. */
export function startConversationSaves(store: { getState(): AgentState; subscribe(listener: (state: AgentState, previous: AgentState) => void): () => void }) {
  const write = (id: string) => {
    clearTimeout(timers.get(id)?.timer)
    timers.delete(id)
    const thread = store.getState().threads.find((t) => t.id === id)
    if (!project || !thread) return
    // Only its tab changed: the rest is on disk, read it to write it whole.
    const record = thread.loaded ? Promise.resolve(toRecord(thread))
      : bridge.invoke('agent:readConversation', id).then((kept) => (kept ? { ...kept, title: thread.title, open: thread.open } : null))
    const at = project
    const done = record.then((r) => (r ? bridge.invoke('agent:saveConversation', at, r) : undefined)).catch(() => undefined).finally(() => pendingWrites.delete(done))
    pendingWrites.add(done)
  }
  const schedule = (id: string, ms: number) => {
    const due = Date.now() + ms
    const known = timers.get(id)
    if (known && known.due <= due) return
    clearTimeout(known?.timer)
    timers.set(id, { due, timer: setTimeout(() => write(id), ms) })
  }
  flushNow = () => { for (const id of timers.keys()) write(id) }
  const unsubscribe = store.subscribe((state, previous) => {
    if (!project || state.threads === previous.threads) return
    const before = new Map(previous.threads.map((t) => [t.id, t]))
    for (const thread of state.threads) {
      const was = before.get(thread.id)
      if (was === thread) continue
      if (thread.loaded) {
        // Just read from disk: nothing new.
        if (worthKeeping(thread) && (was?.loaded ?? true)) schedule(thread.id, was?.running ? (thread.running ? SAVE_WORKING_MS : 0) : SAVE_MS)
      } else if (was && (was.open !== thread.open || was.title !== thread.title)) schedule(thread.id, SAVE_MS)
    }
  })
  return {
    /** The project's conversations are listed: changes are saved from now on (and what was said meanwhile). */
    enter(path: string) {
      project = path
      for (const thread of store.getState().threads) if (worthKeeping(thread)) schedule(thread.id, SAVE_MS)
    },
    /** The project closes: what is not saved yet is written, then nothing more. */
    leave() {
      flushNow()
      for (const { timer } of timers.values()) clearTimeout(timer)
      timers.clear()
      project = null
    },
    stop() {
      unsubscribe()
      this.leave()
      flushNow = () => undefined
    },
  }
}
