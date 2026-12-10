/**
 * Every conversation of the project, over the chat: what each is doing now,
 * what it last said, and the ones from earlier. Click one to go on with it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { MessagesSquare, Pencil, SquarePen, Square, Trash2 } from 'lucide-react'
import { Button, IconButton, InlineText, SearchInput } from '@/components/ui'
import { cn } from '@/lib/cn'
import { relativeTime } from '@/shell/time'
import { agentStore, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { StatusMark } from './StatusMark'
import { ExperimentMark } from '@/experiments/ui'
import { STATUS_WORDS, threadLine, threadStatus, useElapsed } from './lib/status'
import { focusComposer, useAgentUi } from './lib/ui-store'

const hasContent = (t: AgentThread) => !t.loaded || t.items.length > 0 || t.queue.length > 0

function Row({ thread, active, onPick }: { thread: AgentThread; active: boolean; onPick: () => void }) {
  const [renaming, setRenaming] = useState(false)
  const status = threadStatus(thread)
  const elapsed = useElapsed(thread.running ? thread.startedAt : null)
  const store = agentStore.getState()
  const line = threadLine(thread)
  return (
    <div className={cn('group/row relative rounded-lg transition-colors duration-100', active ? 'bg-active' : 'hover:bg-hover')} data-conversation-row={thread.id}>
      {renaming ? (
        <div className="px-2 py-2">
          <InlineText autoEdit required maxLength={80} value={thread.title} aria-label="Conversation name" className="text-sm font-medium text-fg"
            onCommit={(title) => store.renameThread(thread.id, title)}
            onEditingChange={(editing) => { if (!editing) setRenaming(false) }} />
        </div>
      ) : (
        <button type="button" onClick={onPick} aria-current={active || undefined} className="flex w-full min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2 text-left">
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <StatusMark status={status} />
            <ExperimentMark threadId={thread.id} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{thread.title}</span>
            <span className="shrink-0 text-2xs text-fg-faint tabular transition-opacity duration-100 group-focus-within/row:opacity-0 group-hover/row:opacity-0">
              {thread.running ? elapsed : relativeTime(thread.updatedAt)}
            </span>
          </span>
          <span className="flex w-full min-w-0 items-baseline gap-1.5 text-xs">
            {status !== 'idle' && status !== 'working' ? (
              <span className={cn('shrink-0', status === 'approval' || status === 'question' ? 'text-warning' : status === 'unread' ? 'text-success' : 'text-fg-muted')}>{STATUS_WORDS[status]}</span>
            ) : null}
            <span className={cn('min-w-0 truncate', status === 'working' ? 'agent-alive' : 'text-fg-subtle')}>{line || 'Nothing said yet'}</span>
          </span>
        </button>
      )}
      {renaming ? null : (
        <div className="absolute top-1 right-1.5 flex gap-0.5 opacity-0 transition-opacity duration-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          {thread.running ? <IconButton size="sm" icon={Square} label="Stop" onClick={() => void store.interrupt(thread.id)} /> : null}
          <IconButton size="sm" icon={Pencil} label="Rename" onClick={() => setRenaming(true)} />
          <IconButton size="sm" icon={Trash2} label="Delete" onClick={() => useAgentUi.getState().askDelete(thread.id)} />
        </div>
      )}
    </div>
  )
}

function Group({ title, threads, activeId, pick }: { title: string; threads: AgentThread[]; activeId: string; pick: (id: string) => void }) {
  if (!threads.length) return null
  return (
    <section aria-label={title} className="flex flex-col gap-0.5">
      <h3 className="px-3 pb-1 text-2xs font-medium text-fg-subtle select-none">{title}</h3>
      {threads.map((t) => <Row key={t.id} thread={t} active={t.id === activeId} onPick={() => pick(t.id)} />)}
    </section>
  )
}

export function ConversationList({ onClose }: { onClose: () => void }) {
  const threads = useAgentStore((s) => s.threads)
  const activeId = useAgentStore((s) => s.activeThreadId)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => rootRef.current?.focus({ preventScroll: true }), [])

  const { working, open, earlier, total } = useMemo(() => {
    const words = query.trim().toLowerCase()
    const all = threads.filter(hasContent)
    const found = all
      .filter((t) => !words || t.title.toLowerCase().includes(words) || threadLine(t).toLowerCase().includes(words) || t.items.some((i) => i.kind === 'user' && i.text.toLowerCase().includes(words)))
      .toSorted((a, b) => b.updatedAt - a.updatedAt)
    return {
      working: found.filter((t) => t.running),
      open: found.filter((t) => !t.running && t.open),
      earlier: found.filter((t) => !t.running && !t.open),
      total: all.length,
    }
  }, [threads, query])

  const pick = (id: string) => {
    agentStore.getState().selectThread(id)
    onClose()
    focusComposer()
  }
  const start = () => {
    agentStore.getState().newThread()
    onClose()
    focusComposer()
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label="All conversations"
      className="flex h-full min-h-0 flex-col bg-panel outline-none"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        onClose()
        focusComposer()
      }}
    >
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <Button variant="secondary" icon={SquarePen} fullWidth onClick={start}>New conversation</Button>
        {total > 5 ? <SearchInput value={query} onValueChange={setQuery} placeholder="Search conversations" /> : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1.5 pt-1 pb-3">
        <Group title="Working now" threads={working} activeId={activeId} pick={pick} />
        <Group title="Open" threads={open} activeId={activeId} pick={pick} />
        <Group title="Earlier" threads={earlier} activeId={activeId} pick={pick} />
        {!working.length && !open.length && !earlier.length ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-fg-subtle">
            <MessagesSquare size={20} strokeWidth={1.5} aria-hidden className="text-fg-faint" />
            {query ? 'No conversation matches.' : 'Your conversations with Claude in this project will be listed here.'}
          </div>
        ) : null}
      </div>
    </div>
  )
}
