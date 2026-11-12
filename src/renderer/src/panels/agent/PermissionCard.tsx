/**
 * Inline approval request. Calm but unmistakable: what the agent wants to do,
 * the key detail (command, or file + diff), and Allow / Always allow / Deny.
 */
import { ShieldQuestion } from 'lucide-react'
import type { AgentPermissionDecision } from '@shared/agent'
import { Button, Icon, Tooltip } from '@/components/ui'
import { CommandBlock, EditCard, KeyValueList } from './ToolDetails'
import { commandOf, editPreview, keyValues } from './lib/tools'
import type { ToolItem } from './lib/tools'
import { answerPermission, useAgentUi } from './lib/ui-store'

export const PERMISSION_SHORTCUTS = {
  allow: 'Mod+Enter',
  always: 'Mod+Shift+Enter',
  deny: 'Mod+Shift+Backspace',
} as const

function question(item: ToolItem): string {
  switch (item.toolKind) {
    case 'command':
      return 'Run this command?'
    case 'edit':
      return editPreview(item)?.isWrite ? 'Write this file?' : 'Apply this edit?'
    case 'read':
      return 'Read this file?'
    case 'search':
      return 'Search the project?'
    case 'web':
      return item.name === 'WebSearch' ? 'Search the web?' : 'Fetch this page?'
    case 'task':
      return 'Start a sub-agent?'
    default:
      return 'Allow this action?'
  }
}

function Detail({ item }: { item: ToolItem }) {
  if (item.toolKind === 'command') {
    const { command, description } = commandOf(item)
    if (command) {
      return (
        <div className="flex flex-col gap-1.5">
          {description ? <p className="text-xs text-fg-muted">{description}</p> : null}
          <CommandBlock command={command} />
        </div>
      )
    }
  }
  if (item.toolKind === 'edit' && editPreview(item)) return <EditCard item={item} maxHeight="max-h-48" />
  const rows = keyValues(item.input)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg-muted">{item.title}</p>
      <KeyValueList rows={rows.slice(0, 8)} />
    </div>
  )
}

export function PermissionCard({ item, shortcuts }: { item: ToolItem; shortcuts: boolean }) {
  const requestId = item.permission!.requestId
  const sent = useAgentUi((s) => s.responded[requestId])
  const answer = (decision: AgentPermissionDecision) => answerPermission(requestId, decision)

  return (
    <section
      data-pending-permission={requestId}
      aria-label={`Approval needed: ${item.title}`}
      className="agent-rise-in my-1 rounded-lg border border-accent-line bg-raised p-3"
    >
      <header className="mb-2.5 flex items-center gap-2">
        <Icon icon={ShieldQuestion} size={14} className="shrink-0 text-accent" />
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{question(item)}</h3>
      </header>
      <Detail item={item} />
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Tooltip content="Allow once" shortcut={shortcuts ? PERMISSION_SHORTCUTS.allow : undefined}>
          <Button
            variant="primary"
            size="sm"
            loading={sent === 'allow'}
            disabled={!!sent && sent !== 'allow'}
            onClick={() => answer('allow')}
          >
            Allow
          </Button>
        </Tooltip>
        <Tooltip
          content="Allow this and similar actions for the rest of this conversation"
          shortcut={shortcuts ? PERMISSION_SHORTCUTS.always : undefined}
        >
          <Button
            size="sm"
            loading={sent === 'allow-always'}
            disabled={!!sent && sent !== 'allow-always'}
            onClick={() => answer('allow-always')}
          >
            Always allow
          </Button>
        </Tooltip>
        <Tooltip content="Deny and let the agent know" shortcut={shortcuts ? PERMISSION_SHORTCUTS.deny : undefined}>
          <Button
            variant="ghost"
            size="sm"
            loading={sent === 'deny'}
            disabled={!!sent && sent !== 'deny'}
            onClick={() => answer('deny')}
          >
            Deny
          </Button>
        </Tooltip>
      </div>
    </section>
  )
}
