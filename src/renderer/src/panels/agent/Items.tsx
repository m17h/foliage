/** Transcript items other than tool calls. All memoized by item reference. */
import { memo } from 'react'
import { withoutResult } from '@shared/agent-review'
import { Check, ChevronRight, CircleAlert, CornerDownRight } from 'lucide-react'
import { Collapse, Icon } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ChatItem } from '@/store/agent'
import { Markdown } from './Markdown'
import { useElapsed } from './lib/status'
import { useAgentUi } from './lib/ui-store'
import { TaggedText } from '@/tags/TagChip'

type Of<K extends ChatItem['kind']> = Extract<ChatItem, { kind: K }>

export const UserMessage = memo(function UserMessage({ item }: { item: Of<'user'> }) {
  return (
    <div className="agent-rise-in flex flex-col items-end gap-1">
      <div className="selectable max-w-[88%] rounded-lg border border-line bg-raised px-3 py-2 text-base break-words whitespace-pre-wrap text-fg">
        <TaggedText text={item.text} tags={item.tags} />
      </div>
      {item.steer ? (
        <span className="flex items-center gap-1 text-2xs text-fg-subtle select-none" role="status">
          <Icon icon={item.steer === 'read' ? Check : CornerDownRight} size={11} className={item.steer === 'read' ? 'text-success' : undefined} />
          {item.steer === 'read' ? 'Read' : 'Waiting for the next step'}
        </span>
      ) : null}
    </div>
  )
})

export const AssistantText = memo(function AssistantText({ item, check = false }: { item: Of<'text'>; check?: boolean }) {
  // A check's result line is for the conversations it was about.
  return <>
    <div className="mb-1 text-2xs font-medium text-fg-subtle select-none">{item.provider === 'codex' ? 'Codex' : 'Claude'}</div>
    <Markdown text={check ? withoutResult(item.text) : item.text} />
  </>
})

function preview(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 140 ? `${line.slice(0, 139)}…` : line
}

export const ThinkingBlock = memo(function ThinkingBlock({ item, active }: { item: Of<'thinking'>; active: boolean }) {
  const open = useAgentUi((s) => s.expanded[item.id]) ?? false
  const setExpanded = useAgentUi((s) => s.setExpanded)
  return (
    <div className="-mx-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setExpanded(item.id, !open)}
        className="group/row flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-sm transition-colors duration-100 ease-out hover:bg-hover"
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center text-fg-subtle">
          <Icon
            icon={ChevronRight}
            size={14}
            className={cn('transition-transform duration-150 ease-out', open && 'rotate-90')}
          />
        </span>
        {active ? (
          <span className="agent-alive shrink-0">Thinking</span>
        ) : (
          <span className="shrink-0 text-fg-subtle">Thought</span>
        )}
        {!open ? <span className="min-w-0 truncate text-xs text-fg-faint">{preview(item.text)}</span> : null}
      </button>
      <Collapse open={open}>
        <div className="ml-3.5 border-l border-line py-1 pr-1.5 pl-3.5">
          <p className="selectable text-sm break-words whitespace-pre-wrap text-fg-subtle">{item.text.trim()}</p>
        </div>
      </Collapse>
    </div>
  )
})

export const Notice = memo(function Notice({ item }: { item: Of<'notice'> }) {
  if (item.tone === 'info') {
    return (
      <div className="flex items-center gap-3 py-0.5 text-xs text-fg-subtle select-none" role="status">
        <span className="h-px flex-1 bg-line" />
        <span className="selectable">{item.text}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
    )
  }
  return (
    <div role="alert" className="flex gap-2 rounded-md bg-danger-soft px-2.5 py-2 text-sm">
      <Icon icon={CircleAlert} size={14} className="mt-px shrink-0 text-danger" />
      <p className="selectable min-w-0 break-words whitespace-pre-wrap text-fg">
        {item.text.split(/(`[^`\n]+`)/).map((part, index) =>
          part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
            <code key={index} className="rounded-sm bg-active px-1 font-mono text-xs">
              {part.slice(1, -1)}
            </code>
          ) : (
            part
          ),
        )}
      </p>
    </div>
  )
})

/** Live line while the agent works between visible outputs, with how long the reply has taken. */
export function WorkingIndicator({ startedAt, author }: { startedAt: number | null; author: string }) {
  const elapsed = useElapsed(startedAt)
  return (
    <div className="flex h-6 items-center gap-2 text-sm" role="status" aria-label={`${author} is working`}>
      <span className="flex size-3.5 shrink-0 items-center justify-center">
        <span className="agent-ring" />
      </span>
      <span className="agent-alive font-medium">Working</span>
      {elapsed ? <span className="text-xs text-fg-faint tabular" aria-hidden>{elapsed}</span> : null}
    </div>
  )
}
