/**
 * Inline approval request. Calm but unmistakable: what the agent wants to do,
 * the key detail (command, or file + diff), and Allow / Always allow / Deny.
 */
import { useEffect, useState } from 'react'
import { ChevronRight, CircleAlert, Coins, Download, ShieldQuestion, SquareTerminal } from 'lucide-react'
import type { AgentPermissionDecision } from '@shared/agent'
import { aboutBytes, formatBytes } from '@shared/blender'
import { Button, Icon, Tooltip } from '@/components/ui'
import { ConnectionGlyph } from '@/panels/connections/ConnectionGlyph'
import { useBlenderStatus, useConnectionsStore } from '@/panels/connections/store'
import { CommandBlock, EditCard, KeyValueList } from './ToolDetails'
import { commandOf, editPreview, keyValues, packageChange, subAgentTasks } from './lib/tools'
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
  const packages = packageChange(item)
  if (packages) {
    const { add, remove } = packages
    const these = (names: string[]) => names.length === 1 ? 'this package' : 'these packages'
    return add.length ? remove.length ? 'Change your game’s packages?' : `Add ${these(add)}?` : remove.length ? `Remove ${these(remove)}?` : 'Download your game’s packages?'
  }
  switch (item.toolKind) {
    case 'command':
      return 'Run this command?'
    case 'edit':
      if (item.name === 'Delete') return 'Delete this file?'
      return editPreview(item)?.isWrite ? 'Write this file?' : 'Apply this edit?'
    case 'read':
      return 'Read this file?'
    case 'search':
      return 'Search the project?'
    case 'web':
      return item.name === 'WebSearch' ? 'Search the web?' : 'Fetch this page?'
    case 'task':
    {
      const many = subAgentTasks(item.input).length
      return many > 1 ? `Start ${many} sub-agents?` : 'Start a sub-agent?'
    }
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
  const packages = packageChange(item)
  if (packages) {
    const { add, remove } = packages
    return (
      <div className="flex flex-col gap-1.5">
        {[['Add', add], ['Remove', remove]].map(([label, names]) => names!.length ? (
          <p key={label as string} className="text-sm break-words text-fg">{add.length && remove.length ? `${label as string} ` : ''}<span className="font-mono text-xs">{(names as string[]).join(', ')}</span></p>
        ) : null)}
        {add.length || !remove.length ? <p className="text-xs text-fg-muted">Free code by other people, from the public npm library. It runs inside your game; nothing of it runs while it is added.</p> : null}
      </div>
    )
  }
  const tasks = subAgentTasks(item.input)
  if (tasks.length) {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-fg-muted">{tasks.length === 1 ? 'It works on one part of the task and uses' : 'They work at the same time, each on one part, and all use'} your Codex limit.</p>
        <ul className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
          {tasks.map((t, i) => (
            <li key={i} className="text-sm text-fg">
              {t.title}
              <p className="line-clamp-2 text-xs text-fg-muted" title={t.task}>{t.task}</p>
            </li>
          ))}
        </ul>
      </div>
    )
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

/**
 * Claude needs Foliage's 3D tools and they aren't downloaded: one small card, asked once.
 * "Get them" starts the download and the waiting call goes on by itself when it is done;
 * "Not now" tells Claude plainly (it uses the engine's own shapes and doesn't ask again in this
 * conversation). When the download starts anyway (Settings, Assets, another conversation), the
 * card answers itself.
 */
function DownloadAsk({ item, shortcuts }: { item: ToolItem; shortcuts: boolean }) {
  const requestId = item.permission!.requestId
  const d = item.permission!.connection!.download!
  const author = item.permission!.provider === 'codex' ? 'Codex' : 'Claude'
  const sent = useAgentUi((s) => s.responded[requestId])
  const builtIn = useBlenderStatus()?.builtIn
  const load = useConnectionsStore((s) => s.load)
  useEffect(() => { if (!useConnectionsStore.getState().state) void load() }, [load])
  const started = builtIn?.state === 'downloading' || builtIn?.state === 'installing' || builtIn?.state === 'ready'
  useEffect(() => {
    if (started && !sent) answerPermission(requestId, 'allow')
  }, [started, sent, requestId])
  const what = d.purpose === 'convert' ? `to open ${d.subject ?? 'this model file'}` : 'to make this model'
  const resume = d.receivedBytes > 0 && d.receivedBytes < d.bytes
  return (
    <section
      data-pending-permission={requestId}
      data-testid="three-d-tools-ask"
      aria-label={`${author} needs Foliage’s 3D tools`}
      className="agent-rise-in my-1 rounded-lg border border-accent-line bg-raised p-3"
    >
      <div className="flex items-start gap-2.5">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          <ConnectionGlyph id="blender" size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-fg">{author} needs Foliage’s 3D tools {what}.</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">
            One download of {aboutBytes(d.bytes)}, once for all your projects. After that, 3D models work offline.
            {resume ? ` ${formatBytes(d.receivedBytes)} of it is here already.` : ''}
          </p>
          {d.problem ? (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-fg-muted">
              <Icon icon={CircleAlert} size={13} className="mt-px shrink-0 text-warning" />
              <span>The last try stopped: {d.problem}</span>
            </p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Tooltip content={`Download ${formatBytes(d.bytes)} now so ${author} can continue`} shortcut={shortcuts ? PERMISSION_SHORTCUTS.allow : undefined}>
              <Button variant="primary" size="sm" icon={Download} loading={sent === 'allow' && !started} disabled={!!sent && sent !== 'allow'} onClick={() => answerPermission(requestId, 'allow')}>
                {d.problem ? 'Try again' : 'Get them'}
              </Button>
            </Tooltip>
            <Tooltip content={`${author} won’t ask again in this conversation`} shortcut={shortcuts ? PERMISSION_SHORTCUTS.deny : undefined}>
              <Button variant="ghost" size="sm" loading={sent === 'deny'} disabled={!!sent && sent !== 'deny'} onClick={() => answerPermission(requestId, 'deny')}>
                Not now
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
    </section>
  )
}

export function PermissionCard({ item, shortcuts }: { item: ToolItem; shortcuts: boolean }) {
  if (item.permission?.connection?.download) return <DownloadAsk item={item} shortcuts={shortcuts} />
  return <ApprovalCard item={item} shortcuts={shortcuts} />
}

function ApprovalCard({ item, shortcuts }: { item: ToolItem; shortcuts: boolean }) {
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
            ? `Let the AI run ${connection.service} scripts for the rest of this conversation without asking`
            : connection
            ? `Let the AI ${connection.spends ? `use ${connection.service} credits` : `change your ${connection.service} library`} for the rest of this conversation without asking`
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
        <Tooltip content="Deny and let the AI know" shortcut={shortcuts ? PERMISSION_SHORTCUTS.deny : undefined}>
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
