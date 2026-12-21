/**
 * Messages being written are kept on this computer, with what is tagged in them, so closing the
 * project or the app never loses one: they are back in the same conversation. One written in a
 * conversation that has no messages yet (so nothing else keeps it) brings that conversation back.
 */
import { MAX_TAGS, parseTags, withoutPictures, type AgentTag } from '@shared/agent-tags'
import { agentStore, createThread } from '@/store/agent'
import { useExperiments } from '@/store/experiments'
import { useAgentUi } from './ui-store'

const KEY = 'foliage.agent.drafts'
const SAVE_MS = 300
const MAX_DRAFTS = 60
/** Characters kept in all: beyond it the oldest messages' pictures go first. */
const MAX_SIZE = 1_500_000

export interface KeptDraft {
  home: string
  text: string
  tags: AgentTag[]
  at: number
  /** The conversation was the one shown. */
  shown?: boolean
}
export type KeptDrafts = Record<string, KeptDraft>

export function readDrafts(json: string | null): KeptDrafts {
  let value: unknown
  try { value = JSON.parse(json ?? '{}') } catch { return {} }
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value as Record<string, Partial<KeptDraft> | null>).flatMap(([id, d]) =>
    d && typeof d.home === 'string' && typeof d.text === 'string' && d.text.trim()
      ? [[id, { home: d.home, text: d.text, tags: parseTags(d.tags), at: typeof d.at === 'number' ? d.at : 0, ...(d.shown === true ? { shown: true } : {}) }]]
      : []))
}

/** What is written: the newest drafts, without the pictures of the oldest when it would be too much. */
export function draftsJson(drafts: KeptDrafts, max = MAX_SIZE): string {
  const newest = Object.entries(drafts).toSorted((a, b) => b[1].at - a[1].at).slice(0, MAX_DRAFTS)
  let json = JSON.stringify(Object.fromEntries(newest))
  for (let i = newest.length - 1; i >= 0 && json.length > max; i--) {
    const [id, draft] = newest[i]!
    newest[i] = [id, { ...draft, tags: withoutPictures(draft.tags) }]
    json = JSON.stringify(Object.fromEntries(newest))
  }
  return json
}

/** Follows the message boxes. Call once at startup, after `startAgentEvents`; returns what stops it. */
export function startDraftKeeping(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): () => void {
  let kept = readDrafts(storage.getItem(KEY))
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    clearTimeout(timer)
    timer = undefined
    try { storage.setItem(KEY, draftsJson(kept)) } catch { /* full or blocked: the messages stay for this run */ }
  }
  const later = () => { timer ??= setTimeout(write, SAVE_MS) }

  const stopUi = useAgentUi.subscribe((state, previous) => {
    if (state.drafts === previous.drafts && state.tags === previous.tags) return
    const { home } = useExperiments.getState()
    const { threads, activeThreadId } = agentStore.getState()
    for (const { id } of threads) {
      const text = state.drafts[id] ?? ''
      if (text === (previous.drafts[id] ?? '') && state.tags[id] === previous.tags[id]) continue
      kept = { ...kept }
      if (text.trim() && home) kept[id] = { home, text, tags: (state.tags[id] ?? []).slice(0, MAX_TAGS), at: Date.now(), ...(id === activeThreadId ? { shown: true } : {}) }
      else delete kept[id]
      later()
    }
  })

  const stopThreads = agentStore.subscribe((state, previous) => {
    if (state.threads === previous.threads) return
    const { home } = useExperiments.getState()
    if (!home) return
    const now = new Set(state.threads.map((t) => t.id))
    // The project's conversations were just listed.
    const listed = state.threads.some((t) => !t.loaded && !previous.threads.some((p) => p.id === t.id))
    if (!listed) {
      // The user deleted or closed it: its message goes with it. (A project that closes replaces them all.)
      const gone = previous.threads.filter((t) => !now.has(t.id) && kept[t.id])
      if (gone.length && state.threads.some((t) => previous.threads.some((p) => p.id === t.id))) {
        kept = { ...kept }
        for (const { id } of gone) delete kept[id]
        later()
      }
    }
    restore(home)
  })

  const restore = (home: string) => {
    const { threads } = agentStore.getState()
    const ui = useAgentUi.getState()
    for (const { id } of threads) {
      const draft = kept[id]
      if (draft && draft.home === home && ui.drafts[id] === undefined) ui.restoreDraft(id, draft.text, draft.tags)
    }
  }
  /** Messages of conversations that had none yet: the conversation comes back with it. */
  const bringBack = (home: string) => {
    restore(home)
    const known = new Set(agentStore.getState().threads.map((t) => t.id))
    const lost = Object.entries(kept).filter(([id, d]) => d.home === home && !known.has(id))
    if (!lost.length) return
    const ui = useAgentUi.getState()
    const { defaultProvider, defaults } = agentStore.getState()
    for (const [id, draft] of lost) ui.restoreDraft(id, draft.text, draft.tags)
    agentStore.setState((state) => {
      // The untouched conversation the project opened with makes room for it.
      const untouched = state.threads.filter((t) => t.loaded && !t.running && !t.items.length && !t.queue.length && !(useAgentUi.getState().drafts[t.id] ?? '').trim())
      const back = lost.map(([id]) => ({ ...createThread(defaultProvider, defaults), id }))
      const shown = lost.find(([, d]) => d.shown)?.[0]
      const threads = [...state.threads.filter((t) => !untouched.includes(t)), ...back]
      const active = shown ?? (threads.some((t) => t.id === state.activeThreadId) ? state.activeThreadId : back[0]!.id)
      return { threads, activeThreadId: active }
    })
  }
  const onListed = () => {
    const { home } = useExperiments.getState()
    if (home) bringBack(home)
  }
  window.addEventListener('pagehide', write)
  window.addEventListener('foliage:conversations-listed', onListed)
  return () => {
    stopUi()
    stopThreads()
    window.removeEventListener('pagehide', write)
    window.removeEventListener('foliage:conversations-listed', onListed)
    if (timer) write()
  }
}
