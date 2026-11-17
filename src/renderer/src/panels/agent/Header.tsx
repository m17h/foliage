/** Panel header: provider, conversation switcher, new conversation, overflow. */
import { Check, ChevronDown, Copy, Ellipsis, RefreshCw, SquarePen, X } from 'lucide-react'
import { DropdownMenu as DM } from 'radix-ui'
import type { AgentProviderStatus } from '@shared/agent'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Icon,
  IconButton,
  MenuItemContent,
  PanelHeader,
  Spinner,
  Tooltip,
  menuItemClass,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { copyText } from './CopyButton'
import { ProviderGlyph } from './ProviderGlyph'
import { threadToMarkdown } from './lib/export'
import { prettyModel } from './lib/format'
import { focusComposer } from './lib/ui-store'

function ConversationsMenu({ thread }: { thread: AgentThread }) {
  const threads = useAgentStore((s) => s.threads)
  const selectThread = useAgentStore((s) => s.selectThread)
  const closeThread = useAgentStore((s) => s.closeThread)
  const newThread = useAgentStore((s) => s.newThread)
  const othersRunning = threads.some((t) => t.id !== thread.id && t.running)

  return (
    <DropdownMenu>
      <Tooltip content="Conversations" side="bottom">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Conversation: ${thread.title}. Switch conversation`}
            className={cn(
              'flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md px-1 text-sm font-semibold text-fg',
              'transition-colors duration-100 ease-out hover:bg-hover data-[state=open]:bg-active',
            )}
          >
            <span className="min-w-0 truncate">{thread.title}</span>
            {othersRunning ? (
              <span aria-label="Another conversation is running" className="size-1.5 shrink-0 rounded-full bg-accent" />
            ) : null}
            <Icon icon={ChevronDown} size={12} className="shrink-0 text-fg-subtle" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-16px)]">
        <DropdownMenuLabel>Conversations</DropdownMenuLabel>
        {threads
          .slice()
          .reverse()
          .map((t) => {
            const active = t.id === thread.id
            return (
              <DM.Item
                key={t.id}
                className={cn(menuItemClass, 'pr-1')}
                onSelect={() => {
                  selectThread(t.id)
                  focusComposer()
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Delete') {
                    event.preventDefault()
                    closeThread(t.id)
                  }
                }}
              >
                <MenuItemContent
                  icon={active ? Check : undefined}
                  inset={!active}
                  trailing={
                    <span className="ml-1 flex shrink-0 items-center gap-1">
                      {t.running ? <Spinner size={12} label="Running" className="text-fg-subtle" /> : null}
                      <span
                        role="button"
                        aria-label={`Close ${t.title}`}
                        title="Close conversation (Delete)"
                        className="flex size-5 items-center justify-center rounded-sm text-fg-faint opacity-0 transition-opacity group-data-highlighted/item:opacity-100 hover:bg-hover hover:text-fg"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          closeThread(t.id)
                        }}
                      >
                        <Icon icon={X} size={12} />
                      </span>
                    </span>
                  }
                >
                  <span className={cn(!active && 'text-fg-muted')}>{t.title}</span>
                </MenuItemContent>
              </DM.Item>
            )
          })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          icon={SquarePen}
          onSelect={() => {
            newThread()
            focusComposer()
          }}
        >
          New conversation
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AgentHeader({
  thread,
  provider,
  ready,
}: {
  thread: AgentThread
  provider: AgentProviderStatus | null
  ready: boolean
}) {
  const newThread = useAgentStore((s) => s.newThread)
  const closeThread = useAgentStore((s) => s.closeThread)
  const refreshStatus = useAgentStore((s) => s.refreshStatus)
  const statusLoading = useAgentStore((s) => s.statusLoading)
  const providerLabel = provider?.label ?? 'Claude Code'
  const model = thread.activeModel ? prettyModel(thread.activeModel) : null
  const identity = [providerLabel, provider?.version, model].filter(Boolean).join(' · ')

  return (
    <PanelHeader
      icon={
        <Tooltip content={identity} side="bottom">
          <span className="flex text-fg-muted" aria-label={identity}>
            <ProviderGlyph size={14} />
          </span>
        </Tooltip>
      }
      title={ready ? <ConversationsMenu thread={thread} /> : providerLabel}
      actions={
        <>
          {ready && model ? (
            <span className="mr-1 hidden max-w-28 truncate text-xs text-fg-faint select-none @sm:inline" title={thread.activeModel ?? ''}>
              {model}
            </span>
          ) : null}
          {ready ? (
            <IconButton
              label="New conversation"
              icon={SquarePen}
              tooltipSide="bottom"
              disabled={thread.items.length === 0}
              onClick={() => {
                newThread()
                focusComposer()
              }}
            />
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More" icon={Ellipsis} tooltipSide="bottom" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {ready ? (
                <DropdownMenuItem
                  icon={Copy}
                  disabled={thread.items.length === 0}
                  onSelect={async () => {
                    if (await copyText(threadToMarkdown(thread))) toast.success('Conversation copied')
                  }}
                >
                  Copy conversation
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem icon={RefreshCw} disabled={statusLoading} onSelect={() => void refreshStatus(true)}>
                Check Claude Code installation
              </DropdownMenuItem>
              {ready ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    icon={X}
                    danger
                    disabled={thread.items.length === 0 && !thread.running}
                    onSelect={() => closeThread(thread.id)}
                  >
                    Close conversation
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}
