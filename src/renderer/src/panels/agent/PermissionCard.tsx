/**
 * Inline approval request. Calm but unmistakable: what the agent wants to do,
 * the key detail (command, or file + diff), and Allow / Always allow / Deny.
 */
import { useState } from 'react'
import { ChevronRight, Coins, ShieldQuestion, SquareTerminal } from 'lucide-react'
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
  const connection = item.permission?.connection
  if (connection?.program) return `Run a ${connection.service} script?`
  if (connection) {
    return connection.spends ? `Use ${connection.service} credits?` : connection.changesLibrary ? `Change your ${connection.service} library?` : `Allow this ${connection.service} action?`
  }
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

/** A program on this computer runs a script (Blender): what it makes, what that means, the script on demand. */
function ProgramDetail({ item }: { item: ToolItem }) {
  const c = item.permission!.connection!
  const p = c.program!
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg">
        {c.service} · {c.action}
        {p.scriptPath ? <span className="font-mono text-xs text-fg-muted"> {p.scriptPath}</span> : null}
      </p>
      <p className="flex items-start gap-1.5 text-xs text-fg-muted">
        <Icon icon={SquareTerminal} size={13} className="mt-px shrink-0 text-fg-subtle" />
        <span>
          Runs a Python script in {p.runs} on this computer. Like a command, a script could change things on your
          computer; the engine only lets it write new files in this project (or the ones it made before).
        </span>
      </p>
      {p.inputs.length ? <p className="text-xs text-fg-subtle">Starts from {p.inputs.join(', ')}</p> : null}
      {p.script ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="inline-flex w-fit items-center gap-1 rounded-sm text-xs text-accent-hover transition-colors duration-100 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Icon icon={ChevronRight} size={12} className={open ? 'rotate-90 transition-transform duration-100' : 'transition-transform duration-100'} />
          {open ? 'Hide script' : `Show script (${p.script.split('\n').length} lines)`}
        </button>
      ) : (
        <p className="text-xs text-fg-subtle">Runs the saved script as it is.</p>
      )}
      {open && p.script ? (
        <pre className="selectable max-h-60 overflow-auto rounded-md border border-line bg-raised px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap text-fg">
          {p.script}
        </pre>
      ) : null}
    </div>
  )
}

/** A call to a connected service: what it makes and what it costs, in plain words. */
function ConnectionDetail({ item }: { item: ToolItem }) {
  const c = item.permission!.connection!
  if (c.program) return <ProgramDetail item={item} />
  const cost = c.spends
    ? c.estimate
      ? `${c.estimate.charAt(0).toUpperCase()}${c.estimate.slice(1)} from your ${c.service} balance`
      : `Uses your ${c.service} credits; the price depends on size and mode`
    : `Free, but changes what’s saved in your ${c.service} account`
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg">
        {c.service} · {c.action}
        {c.subject ? <span className="text-fg-muted"> “{c.subject}”</span> : null}
      </p>
      <p className="flex items-center gap-1.5 text-xs text-fg-muted">
        <Icon icon={Coins} size={13} className={c.spends ? 'shrink-0 text-warning' : 'shrink-0 text-fg-subtle'} />
        {cost}
      </p>
      {/* The description is already shown as the subject above. */}
      <KeyValueList rows={keyValues(item.input).filter((row) => row.value !== c.subject).slice(0, 6)} />
    </div>
  )
}

function Detail({ item }: { item: ToolItem }) {
  if (item.permission?.connection) return <ConnectionDetail item={item} />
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
  const connection = item.permission!.connection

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
          content={connection?.program
            ? `Let the agent run ${connection.service} scripts for the rest of this conversation without asking`
            : connection
            ? `Let the agent ${connection.spends ? `use ${connection.service} credits` : `change your ${connection.service} library`} for the rest of this conversation without asking`
            : 'Allow this and similar actions for the rest of this conversation'}
          shortcut={shortcuts ? PERMISSION_SHORTCUTS.always : undefined}
        >
          <Button
            size="sm"
            loading={sent === 'allow-always'}
            disabled={!!sent && sent !== 'allow-always'}
            onClick={() => answer('allow-always')}
          >
            {connection ? 'Allow for this conversation' : 'Always allow'}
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
