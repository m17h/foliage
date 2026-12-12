/** Panel header: every conversation (the list), the ones at hand (tabs), a new one, overflow. */
import { Copy, Ellipsis, FlaskConical, MessagesSquare, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { moveConversation } from '@/experiments/actions'
import { experimentOfThread, useExperiments } from '@/store/experiments'
import type { AgentProviderStatus } from '@shared/agent'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  PanelHeader,
  toast,
} from '@/components/ui'
import { openSettings } from '@/panels/connections/store'
import { useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { ConversationTabs } from './ConversationTabs'
import { copyText } from './CopyButton'
import { ProviderGlyph } from './ProviderGlyph'
import { threadToMarkdown } from './lib/export'
import { prettyModel } from './lib/format'
import { focusComposer, useAgentUi } from './lib/ui-store'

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
  const refreshStatus = useAgentStore((s) => s.refreshStatus)
  const checkTogether = useAgentStore((s) => s.checkTogether)
  const statusLoading = useAgentStore((s) => s.statusLoading)
  const listOpen = useAgentUi((s) => s.listOpen)
  const setListOpen = useAgentUi((s) => s.setListOpen)
  const providerLabel = provider?.label ?? (thread.provider === 'codex' ? 'Codex' : 'Claude Code')
  const model = thread.activeModel ? prettyModel(thread.activeModel) : null
  const identity = [providerLabel, provider?.version, model].filter(Boolean).join(' · ')
  const inExperiment = useExperiments((s) => experimentOfThread(thread.id, s) !== null)

  return (
    <PanelHeader
      className={ready ? 'gap-1 pl-1' : undefined}
      icon={<ProviderGlyph size={14} />}
      title={ready ? `Conversation: ${thread.title}` : providerLabel}
      tabs={ready ? (
        <>
          <IconButton label={listOpen ? 'Back to the chat' : 'All conversations'} icon={MessagesSquare} tooltipSide="bottom" pressed={listOpen} onClick={() => setListOpen(!listOpen)} />
          {listOpen ? <span className="ui-swap min-w-0 flex-1 truncate px-1 text-sm font-semibold text-fg">Conversations</span> : <ConversationTabs />}
        </>
      ) : undefined}
      actions={
        <>
          {ready && !listOpen ? (
            <IconButton
              label="New conversation"
              icon={Plus}
              tooltipSide="bottom"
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
              <DropdownMenuLabel>{identity}</DropdownMenuLabel>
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
              {ready && !inExperiment ? (
                <DropdownMenuItem icon={FlaskConical} disabled={thread.running || thread.finishing || !thread.loaded} onSelect={() => void moveConversation(thread)} description="Go on in a copy of your game; bring in what you like later">
                  Move to an experiment
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem icon={MessagesSquare} onSelect={() => openSettings('ai-accounts')}>
                AI accounts…
              </DropdownMenuItem>
              <DropdownMenuItem icon={RefreshCw} disabled={statusLoading} onSelect={() => void refreshStatus(true, thread.provider === 'codex')}>
                Check {providerLabel} installation
              </DropdownMenuItem>
              {ready ? (
                <DropdownMenuCheckboxItem checked={checkTogether} onCheckedChange={(on) => useAgentStore.getState().setCheckTogether(on === true)}>
                  Check conversations that overlap
                </DropdownMenuCheckboxItem>
              ) : null}
              {ready ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem icon={Trash2} danger disabled={thread.items.length === 0 && !thread.running} onSelect={() => useAgentUi.getState().askDelete(thread.id)}>
                    Delete conversation…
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
