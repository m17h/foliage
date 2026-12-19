/**
 * The conversations at hand, in the panel's header: one is just its name
 * (double-click renames it), several are tabs that share the width like a
 * browser's. Each shows what it is up to; working ones always have a tab.
 */
import { useEffect, useRef, useState } from 'react'
import { FlaskConical, Pencil, Square, Trash2, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Icon,
  InlineText,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { agentStore, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { StatusMark } from './StatusMark'
import { ExperimentMark } from '@/experiments/ui'
import { moveConversation } from '@/experiments/actions'
import { experimentOfThread, useExperiments } from '@/store/experiments'
import { useLeaving } from './lib/leaving'
import { STATUS_WORDS, currentStep, threadStatus } from './lib/status'
import { focusComposer, useAgentUi } from './lib/ui-store'

function Tab({ thread, active, alone, leaving, fresh }: { thread: AgentThread; active: boolean; alone: boolean; leaving: boolean; fresh: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [renaming, setRenaming] = useState(false)
  const status = threadStatus(thread)
  const shown = active && status === 'unread' ? 'idle' : status
  const step = currentStep(thread)
  const store = agentStore.getState()
  const experiment = useExperiments((s) => experimentOfThread(thread.id, s)?.name ?? null)

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [active])

  if (renaming) {
    return (
      <div className="flex h-6 min-w-24 flex-1 items-center">
        <InlineText
          autoEdit
          required
          maxLength={80}
          value={thread.title}
          aria-label="Conversation name"
          className="text-sm text-fg"
          onCommit={(title) => store.renameThread(thread.id, title)}
          onEditingChange={(editing) => {
            if (!editing) setRenaming(false)
          }}
        />
      </div>
    )
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={ref}
          data-conversation-tab={leaving ? undefined : thread.id}
          data-fresh={fresh || undefined}
          data-gone={leaving || undefined}
          inert={leaving}
          className={cn(
            'agent-tab group/tab relative flex h-6 items-center rounded-md',
            !alone && (active ? 'bg-active' : 'hover:bg-hover'),
          )}
          onAuxClick={(event) => {
            if (event.button === 1) store.closeThread(thread.id)
          }}
        >
          <Tooltip content={[thread.title, experiment ? `Experiment: ${experiment}` : null, STATUS_WORDS[status], step].filter(Boolean).join(' · ')} side="bottom">
            <button
              type="button"
              role={alone ? undefined : 'tab'}
              aria-selected={alone ? undefined : active}
              onClick={() => {
                store.selectThread(thread.id)
                focusComposer()
              }}
              onDoubleClick={() => setRenaming(true)}
              onKeyDown={(event) => {
                if (event.key === 'F2') setRenaming(true)
              }}
              className={cn(
                'flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-sm',
                active ? 'font-medium text-fg' : 'text-fg-subtle group-hover/tab:text-fg-muted',
                alone && 'font-semibold',
              )}
            >
              <StatusMark status={shown} />
              <ExperimentMark threadId={thread.id} />
              <span className="agent-tab-name min-w-0 flex-1 overflow-hidden whitespace-nowrap">{thread.title}</span>
            </button>
          </Tooltip>
          {!alone && !thread.running ? (
            <button
              type="button"
              aria-label={`Close the tab ${thread.title}`}
              title="Close the tab (it stays in the list)"
              onClick={() => store.closeThread(thread.id)}
              className={cn(
                'absolute right-1 flex size-4 items-center justify-center rounded-sm text-fg-subtle opacity-0 transition-opacity duration-100',
                'group-hover/tab:opacity-100 hover:text-fg focus-visible:opacity-100',
                active ? 'bg-active' : 'bg-hover',
              )}
            >
              <Icon icon={X} size={11} />
            </button>
          ) : null}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {thread.running ? <ContextMenuItem icon={Square} onSelect={() => void store.requestStop(thread.id)}>Stop</ContextMenuItem> : null}
        <ContextMenuItem icon={Pencil} onSelect={() => setTimeout(() => setRenaming(true), 120)}>Rename</ContextMenuItem>
        <ContextMenuItem icon={X} disabled={thread.running || alone} onSelect={() => store.closeThread(thread.id)}>Close tab</ContextMenuItem>
        {experiment ? null : (
          <ContextMenuItem icon={FlaskConical} disabled={thread.running || thread.finishing || !thread.loaded} onSelect={() => void moveConversation(thread)} description="Go on in a copy of your game; bring in what you like later">
            Move to an experiment
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger disabled={!thread.items.length && thread.loaded} onSelect={() => useAgentUi.getState().askDelete(thread.id)}>Delete…</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function ConversationTabs() {
  const threads = useAgentStore((s) => s.threads)
  const activeId = useAgentStore((s) => s.activeThreadId)
  const tabs = threads.filter((t) => t.open || t.running || t.id === activeId)
  const shown = useLeaving(tabs)
  const alone = tabs.length === 1
  return (
    <div
      role={alone ? undefined : 'tablist'}
      aria-label={alone ? undefined : 'Conversations'}
      className="agent-tabs flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden"
      onWheel={(event) => {
        if (event.deltaY) event.currentTarget.scrollLeft += event.deltaY
      }}
    >
      {shown.map(({ item, leaving, fresh }) => (
        <Tab key={item.id} thread={item} active={item.id === activeId} alone={alone} leaving={leaving} fresh={fresh} />
      ))}
    </div>
  )
}
