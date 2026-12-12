/**
 * The conversation: one scroll area that follows the stream, renders each item
 * kind, and surfaces pending approvals even when they are scrolled out of view.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ArrowDown, ShieldQuestion } from 'lucide-react'
import { Appear, Button, Icon, Tooltip, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { AgentThread, ChatItem } from '@/store/agent'
import { AssistantText, Notice, ThinkingBlock, UserMessage, WorkingIndicator } from './Items'
import { SuggestedExperiment, suggestsExperiment } from '@/experiments/ui'
import { CheckIntro, RelayNote, TogetherCard } from './Together'
import { ToolRow } from './ToolRow'
import { ReplyMetrics } from './ReplyMetrics'
import { ReplyUndo } from './ReplyUndo'
import { usageSummary } from './lib/format'
import { prefersReducedMotion, useStickToBottom } from './useStickToBottom'
// After a turn: where what the AI made lives and how to change it by hand (learn/AgentWhere.tsx).
import { WhereItLives } from '@/learn/AgentWhere'

const isActivity = (item: ChatItem | undefined) => item?.kind === 'tool' || item?.kind === 'thinking'

/** Vertical rhythm: turns breathe, consecutive activity rows stack tightly. */
function gapBefore(prev: ChatItem | undefined, item: ChatItem): string {
  if (!prev) return ''
  if (item.kind === 'user') return 'mt-6'
  if (isActivity(item) && isActivity(prev)) return ''
  if (prev.kind === 'user') return 'mt-4'
  if (item.kind === 'notice' || item.kind === 'together' || item.kind === 'relay' || prev.kind === 'together' || prev.kind === 'relay') return 'mt-3'
  if (item.kind === 'reply-end') return 'mt-1.5'
  return isActivity(item) || isActivity(prev) ? 'mt-2.5' : 'mt-3'
}

function showWorking(thread: AgentThread): boolean {
  if (!thread.running) return false
  const last = thread.items[thread.items.length - 1]
  if (!last || last.kind === 'user' || last.kind === 'notice' || last.kind === 'relay' || last.kind === 'together') return true
  if (last.kind === 'tool') return last.status !== 'running' && last.permission?.state !== 'pending'
  return false
}

/** Pending approval cards that are not (mostly) visible in the scroll area. */
function useHiddenPending(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  pendingIds: string[],
): string[] {
  const key = pendingIds.join('|')
  const [hidden, setHidden] = useState<string[]>([])
  useEffect(() => {
    const root = scrollRef.current
    const content = contentRef.current
    const ids = key ? key.split('|') : []
    if (!root || !content || !ids.length) {
      setHidden([])
      return
    }
    const visible = new Map<string, boolean>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.pendingPermission
          if (id) visible.set(id, entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 96)
        }
        setHidden(ids.filter((id) => !visible.get(id)))
      },
      { root, threshold: [0, 0.25, 0.5, 0.75, 1] },
    )
    content.querySelectorAll<HTMLElement>('[data-pending-permission]').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [scrollRef, contentRef, key])
  return hidden
}

function revealPermission(content: HTMLElement | null, requestId: string) {
  const card = content?.querySelector<HTMLElement>(`[data-pending-permission="${CSS.escape(requestId)}"]`)
  if (!card) return
  card.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  card.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}

// Keep every message in the DOM for selection, scrolling and approvals.
// A delta replaces one item. Skip reconciling unchanged groups, including
// their wrappers, while still handling edits anywhere in the history.
const groupSize = 32
interface GroupProps {
  items: ChatItem[]
  before: ChatItem | undefined
  threadId: string
  check: boolean
  firstPendingId: string | null
  streaming: boolean
  suggestion: AgentThread | null
}

const MessageGroup = memo(function MessageGroup({
  items, before, threadId, check, firstPendingId, streaming, suggestion,
}: GroupProps) {
  const candidate = suggestion && items.findLast(i => i.kind === 'text' || i.kind === 'user')
  return items.map((item, index) => {
    // "Undo Claude's changes" only under replies that changed files.
    if (item.kind === 'reply-end' && !item.redo && !item.changed && !item.metrics) return null
    const gap = gapBefore(index ? items[index - 1] : before, item)
    let node
    switch (item.kind) {
      case 'user':
        node = item.review ? <CheckIntro members={item.review.members} /> : <UserMessage item={item} />
        break
      case 'text':
        node = <AssistantText item={item} check={check} />
        if (suggestion && item === candidate) node = <>{node}<SuggestedExperiment thread={suggestion} /></>
        break
      case 'thinking':
        node = <ThinkingBlock item={item} active={streaming && index === items.length - 1} />
        break
      case 'tool':
        node = <ToolRow item={item} shortcuts={item.permission?.requestId === firstPendingId} />
        break
      case 'notice':
        node = <Notice item={item} />
        break
      case 'relay':
        node = <RelayNote item={item} />
        break
      case 'together':
        node = <TogetherCard threadId={threadId} item={item} />
        break
      case 'reply-end':
        node = <><ReplyUndo threadId={threadId} item={item} /><ReplyMetrics item={item} /></>
        break
    }
    return (
      <div key={item.id} className={cn('min-w-0', gap)}>
        {node}
      </div>
    )
  })
}, (a, b) =>
  a.before === b.before && a.threadId === b.threadId && a.check === b.check &&
  a.firstPendingId === b.firstPendingId && a.streaming === b.streaming && a.suggestion === b.suggestion &&
  a.items.length === b.items.length && a.items.every((item, i) => item === b.items[i]),
)

function messageGroups(thread: AgentThread, firstPendingId: string | null) {
  const { items } = thread
  const last = thread.running ? -1 : items.findLastIndex(i => i.kind === 'user' || i.kind === 'text')
  const candidate = items[last]
  const suggest = candidate?.kind === 'text' && suggestsExperiment(candidate.text)
  const groups = []
  for (let start = 0; start < items.length; start += groupSize) {
    const end = start + groupSize
    groups.push(
      <MessageGroup key={start} items={items.slice(start, end)} before={items[start - 1]}
        threadId={thread.id} check={thread.review !== null} firstPendingId={firstPendingId}
        streaming={thread.running && end >= items.length}
        suggestion={suggest && last >= start && last < end ? thread : null} />,
    )
  }
  return groups
}

export function Transcript({ thread }: { thread: AgentThread }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const { atBottom, scrollToBottom } = useStickToBottom(scrollRef, contentRef, thread.id)
  const items = thread.items

  const pending = useMemo(() => {
    const requests = []
    for (const item of items) {
      if (item.kind === 'tool' && item.permission?.state === 'pending') {
        requests.push({ id: item.permission.requestId, title: item.title })
      }
    }
    return requests
  }, [items])
  const pendingIds = useMemo(() => pending.map((p) => p.id), [pending])
  const hiddenPending = useHiddenPending(scrollRef, contentRef, pendingIds)
  const firstPendingId = pendingIds[0] ?? null

  // Sending a message always brings the conversation back to the bottom.
  const lastUserId = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === 'user') return items[i]!.id
    return null
  }, [items])
  const seenUser = useRef(lastUserId)
  useEffect(() => {
    if (lastUserId && lastUserId !== seenUser.current) scrollToBottom(false)
    seenUser.current = lastUserId
  }, [lastUserId, scrollToBottom])

  const working = showWorking(thread)
  const last = items.at(-1)
  const usage = !thread.running && thread.lastUsage && items.length && !(last?.kind === 'reply-end' && last.metrics) ? usageSummary(thread.lastUsage) : null
  const firstHidden = hiddenPending[0]
  const hiddenTitle = pending.find((p) => p.id === firstHidden)?.title

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [overflow-anchor:none]"
        role="log"
        aria-label="Conversation"
        aria-live="off"
      >
        <div ref={contentRef} className="flex min-w-0 flex-col px-3 pt-3 pb-4">
          {messageGroups(thread, firstPendingId)}
          {working ? (
            <div className={cn('agent-fade-in', items.length && (isActivity(items[items.length - 1]) ? '' : 'mt-2.5'))}>
              <WorkingIndicator startedAt={thread.startedAt} author={thread.provider === 'codex' ? 'Codex' : 'Claude'} />
            </div>
          ) : null}
          <WhereItLives thread={thread} />
          {usage ? (
            <p className="mt-3 flex gap-1.5 text-2xs text-fg-faint tabular select-none" aria-label="Last turn usage">
              {usage.map((part, index) => (
                <span key={index} className="flex gap-1.5">
                  {index ? <span aria-hidden>·</span> : null}
                  {part}
                </span>
              ))}
            </p>
          ) : null}
        </div>
      </div>

      {firstHidden ? (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-center">
          <Appear
            role="alert"
            className="pointer-events-auto flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-accent-line bg-overlay pr-1 pl-2.5 shadow-popover"
          >
            <Icon icon={ShieldQuestion} size={14} className="shrink-0 text-accent" />
            <p className="flex min-w-0 flex-1 items-baseline gap-1.5 text-sm">
              <span className="shrink-0 font-medium text-fg">
                {pending.length > 1 ? `${pending.length} approvals needed` : 'Approval needed'}
              </span>
              <span className="min-w-0 truncate text-xs text-fg-subtle">{hiddenTitle}</span>
            </p>
            <Button size="sm" onClick={() => revealPermission(contentRef.current, firstHidden)}>
              Review
            </Button>
          </Appear>
        </div>
      ) : !atBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Tooltip content="Jump to latest">
            <button
              ref={motionRef}
              data-motion="rise"
              type="button"
              aria-label="Jump to latest"
              onClick={() => scrollToBottom()}
              className="pointer-events-auto flex size-7 items-center justify-center rounded-full border border-line-strong bg-overlay text-fg-muted shadow-popover transition-colors duration-100 hover:bg-hover hover:text-fg"
            >
              <Icon icon={ArrowDown} size={14} />
            </button>
          </Tooltip>
        </div>
      ) : null}
    </div>
  )
}
