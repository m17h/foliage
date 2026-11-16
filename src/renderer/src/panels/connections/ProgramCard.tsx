/**
 * A program on this computer in Settings (Blender): no account or token. What
 * it is, whether the engine found a working installation, Check again /
 * Choose installation…, and what the agent may do with it.
 */
import { Download, FolderSearch, RefreshCw, Undo2 } from 'lucide-react'
import type { ProgramInfo, ProgramStatus } from '@shared/connections'
import { Badge, Button, Spinner } from '@/components/ui'
import type { BadgeVariant } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { ConnectionGlyph } from './ConnectionGlyph'
import { Note, SettingRow, ago } from './ConnectionCard'
import { useConnectionsStore } from './store'
import { ManagedToolRow } from '@/splats/make/ManagedToolRow'

function statusBadge(status: ProgramStatus): { label: string; variant: BadgeVariant } {
  switch (status.state) {
    case 'checking': return { label: 'Checking…', variant: 'neutral' }
    case 'found': return status.enabled ? { label: 'Ready', variant: 'success' } : { label: 'Paused', variant: 'neutral' }
    case 'too-old': return { label: 'Needs a newer version', variant: 'warning' }
    case 'broken': return { label: 'Not working', variant: 'warning' }
    default: return { label: 'Not found', variant: 'neutral' }
  }
}

function headline(info: ProgramInfo, status: ProgramStatus): string {
  switch (status.state) {
    case 'checking': return `Looking for ${info.name}…`
    case 'found': return `Found ${info.name} ${status.install?.version ?? ''}`.trim()
    case 'too-old': return `Found an older ${info.name}`
    case 'broken': return `Found ${info.name}, but it doesn’t start`
    default: return `${info.name} isn’t installed on this computer`
  }
}

export function ProgramCard({ info, status }: { info: ProgramInfo; status: ProgramStatus }) {
  const busy = useConnectionsStore((s) => s.programBusy[info.id] ?? null)
  const error = useConnectionsStore((s) => s.programErrors[info.id] ?? null)
  const check = useConnectionsStore((s) => s.checkProgram)
  const choose = useConnectionsStore((s) => s.chooseProgram)
  const setOptions = useConnectionsStore((s) => s.setProgramOptions)
  const badge = statusBadge(status)
  const checking = status.state === 'checking' || busy === 'checking'
  const found = status.state === 'found'
  const where = status.install?.path ?? status.choice ?? status.candidates[0]?.path ?? null
  const others = status.candidates.filter((c) => c.path !== status.install?.path)

  return (
    <section aria-labelledby={`program-${info.id}`} className="rounded-lg border border-line bg-raised" data-program={info.id} data-state={status.state}>
      <header className="flex items-start gap-3 px-4 pt-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-fg-muted">
          <ConnectionGlyph id={info.id} size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={`program-${info.id}`} className="truncate text-sm font-semibold text-fg">{info.name}</h3>
            <span className="text-2xs text-fg-faint select-none">Optional · free</span>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">{info.purpose}</p>
        </div>
        <Badge variant={badge.variant} size="md" dot={badge.variant === 'success'} className="mt-0.5">
          {checking ? <Spinner size={10} label="Checking" /> : null}
          {badge.label}
        </Badge>
      </header>

      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-line bg-panel py-2 pr-1.5 pl-3">
          <p className="selectable pr-1.5 text-sm text-fg">{checking ? `Looking for ${info.name}…` : headline(info, status)}</p>
          {where ? <p className="selectable truncate pr-1.5 font-mono text-2xs text-fg-muted" title={where}>{where}</p> : null}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-48 flex-1 truncate text-2xs text-fg-subtle">
              {[status.choice ? 'Your choice' : where ? 'Found automatically' : '', status.checkedAt && !checking ? `checked ${ago(status.checkedAt)}` : '']
                .filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase())}
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button size="sm" variant="ghost" icon={RefreshCw} disabled={checking || busy === 'choosing'} onClick={() => void check(info.id)}>
                Check again
              </Button>
              <Button size="sm" variant="ghost" icon={FolderSearch} loading={busy === 'choosing'} disabled={checking} onClick={() => void choose(info.id, 'pick')}>
                Choose installation…
              </Button>
              {status.choice ? (
                <Button size="sm" variant="ghost" icon={Undo2} disabled={checking || busy === 'choosing'} onClick={() => void choose(info.id, 'automatic')}>
                  Find automatically
                </Button>
              ) : null}
            </div>
          </div>
        </div>
        {error ? <Note tone="danger">{error}</Note> : null}
        {status.problem && !checking && !found ? <Note tone="warning">{status.problem}</Note> : null}
        {info.managed && (info.id === 'brush' || info.id === 'colmap') ? <ManagedToolRow id={info.id} /> : null}
        {!found && !checking && !info.managed ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dl className="grid min-w-0 flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-fg-subtle">You need</dt>
              <dd className="text-fg-muted">{info.needs}</dd>
              <dt className="text-fg-subtle">Cost</dt>
              <dd className="text-fg-muted">{info.cost}</dd>
            </dl>
            <Button size="sm" icon={Download} onClick={() => void bridge.invoke('connections:openProgramPage', info.id, 'download')}>
              Get {info.name}
            </Button>
          </div>
        ) : null}
        {found && others.length ? (
          <p className="text-2xs text-fg-subtle">
            Also on this computer: {others.slice(0, 3).map((c) => `${info.name} ${c.version ?? '(no answer)'}${c.usable ? '' : c.version ? ' (too old)' : ''}`).join(', ')}. The newest working one is used.
          </p>
        ) : null}

        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <SettingRow
            label={`Let the AI use ${info.name}`}
            hint={status.enabled ? info.aiUse ?? `The AI can make 3D models with ${info.name} when you ask for them.` : `Paused: the AI doesn’t use ${info.name} at all.`}
            checked={status.enabled}
            onChange={(enabled) => void setOptions(info.id, { enabled })}
          />
          {info.askable === false ? null : <SettingRow
            label={`Ask before running ${info.name} scripts`}
            hint={status.askBeforeRunning
              ? '“Edit automatically” asks before the first script in each conversation. “Full auto” never asks.'
              : 'Scripts run without asking. “Ask first” mode still asks, as it does for every action.'}
            checked={status.askBeforeRunning}
            disabled={!status.enabled}
            onChange={(askBeforeRunning) => void setOptions(info.id, { askBeforeRunning })}
          />}
        </div>
      </div>
    </section>
  )
}
