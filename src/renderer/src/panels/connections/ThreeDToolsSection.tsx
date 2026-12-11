/**
 * Settings → 3D tools: Foliage's 3D tools are Blender. Simple by default:
 * where they stand (ready, using your Blender, not downloaded yet, downloading,
 * a problem) with the one action that fits (Download now, Cancel, Try again,
 * Remove), and "Let Claude make 3D models". Behind More: which Blender is used
 * (automatic, Foliage's own, one found on this computer, or one you choose),
 * Check again, ask before running scripts, and the license.
 */
import { useEffect, useState } from 'react'
import { Download, FolderSearch, RefreshCw, RotateCw, Trash2, X } from 'lucide-react'
import { BUILT_IN_CHOICE, formatBytes } from '@shared/blender'
import { programInfo, type ProgramStatus } from '@shared/connections'
import { Badge, Button, ConfirmDialog, Field, More, Select, Skeleton, Spinner } from '@/components/ui'
import type { BadgeVariant } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { ConnectionGlyph } from './ConnectionGlyph'
import { Note, SettingRow, ago } from './ConnectionCard'
import { useBlenderStatus, useConnectionsStore } from './store'
import { ProgressBar, canGetBuiltIn, downloadSentence, isGettingBuiltIn, progressText } from './three-d-tools'

const AUTOMATIC = 'automatic'

function badge(status: ProgramStatus): { label: string; variant: BadgeVariant } {
  const b = status.builtIn
  if (status.state === 'found') return status.enabled ? { label: 'Ready', variant: 'success' } : { label: 'Off for Claude', variant: 'neutral' }
  if (isGettingBuiltIn(b)) return { label: 'Downloading', variant: 'info' }
  if (b?.state === 'failed') return { label: 'Didn’t finish', variant: 'warning' }
  if (canGetBuiltIn(status)) return { label: 'Not downloaded', variant: 'neutral' }
  if (status.state === 'checking') return { label: 'Checking…', variant: 'neutral' }
  if (status.state === 'too-old' || status.state === 'broken') return { label: 'Not working', variant: 'warning' }
  return { label: 'Not found', variant: 'neutral' }
}

/** The first line: where the 3D tools stand, in plain words. */
function headline(status: ProgramStatus): string {
  const b = status.builtIn
  const install = status.install
  if (install?.source === 'built-in') return 'Ready: Foliage’s 3D tools'
  if (install) return `Using your Blender ${install.version.replace(/^(\d+\.\d+)\.\d+/, '$1').replace(/ LTS$/, '')}`
  if (b?.state === 'downloading') return 'Downloading Foliage’s 3D tools'
  if (b?.state === 'installing') return 'Getting Foliage’s 3D tools ready'
  if (b?.state === 'failed') return 'The download didn’t finish'
  if (canGetBuiltIn(status)) return status.choice && status.choice !== BUILT_IN_CHOICE ? 'The Blender you chose doesn’t work' : 'Not downloaded yet'
  if (status.state === 'checking') return 'Looking for Blender…'
  if (status.state === 'too-old') return 'Your Blender is too old'
  if (status.state === 'broken') return 'Your Blender doesn’t start'
  return 'Blender isn’t installed on this computer'
}

let lookedThisSession = false

export function ThreeDToolsSection() {
  const status = useBlenderStatus()
  const loaded = useConnectionsStore((s) => s.state !== null)
  const checkProgram = useConnectionsStore((s) => s.checkProgram)
  // Settings lists the Blenders on this computer (More › Use): look once per session when the
  // status came from the cache without a full look.
  useEffect(() => {
    if (!status || lookedThisSession || status.candidates.length || status.state === 'checking') return
    lookedThisSession = true
    void checkProgram('blender')
  }, [status, checkProgram])
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">3D tools</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Claude makes 3D models with them (props, buildings, characters with animations), and FBX and OBJ files become
          models Foliage can show. They run on this computer, only while they work; nothing is sent anywhere.
        </p>
      </div>
      {status ? <ToolsCard status={status} /> : loaded ? null : <Loading />}
    </div>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-raised p-4" aria-busy>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-7 w-full" />
    </div>
  )
}

function ToolsCard({ status }: { status: ProgramStatus }) {
  const info = programInfo('blender')
  const busy = useConnectionsStore((s) => s.programBusy.blender ?? null)
  const error = useConnectionsStore((s) => s.programErrors.blender ?? null)
  const setOptions = useConnectionsStore((s) => s.setProgramOptions)
  const builtInAction = useConnectionsStore((s) => s.programBuiltIn)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const b = status.builtIn
  const install = status.install
  const ownReady = b?.state === 'ready'
  const getting = isGettingBuiltIn(b)
  const checking = status.state === 'checking' || busy === 'checking'
  const tag = badge(status)
  const chosenBroken = !install && !!status.choice && status.choice !== BUILT_IN_CHOICE && (status.state === 'broken' || status.state === 'too-old')

  let detail: string | null = null
  if (install?.source === 'built-in') detail = `Blender ${install.version} · ${formatBytes(b?.diskBytes ?? 0)} on this computer`
  else if (install) detail = install.path
  else if (b && (b.state === 'absent' || b.state === 'failed') && !chosenBroken) detail = downloadSentence(b)

  return (
    <section aria-labelledby="three-d-tools-title" className="rounded-lg border border-line bg-raised" data-program="blender" data-state={status.state} data-built-in={b?.state ?? 'none'}>
      <header className="flex items-start gap-3 px-4 pt-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-fg-muted">
          <ConnectionGlyph id="blender" size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 id="three-d-tools-title" className="text-sm font-semibold text-fg" data-testid="three-d-tools-headline">{headline(status)}</h3>
          {detail ? (
            <p className={install && install.source !== 'built-in' ? 'selectable mt-0.5 truncate font-mono text-2xs text-fg-muted' : 'mt-0.5 text-xs leading-relaxed text-fg-muted'} title={detail}>
              {detail}
            </p>
          ) : null}
          {install && install.source !== 'built-in' ? (
            <p className="mt-0.5 text-2xs text-fg-subtle">
              {[status.choice ? 'Your choice' : 'Found on this computer', status.checkedAt && !checking ? `checked ${ago(status.checkedAt)}` : ''].filter(Boolean).join(' · ')}
            </p>
          ) : null}
        </div>
        <Badge variant={tag.variant} size="md" dot={tag.variant === 'success'} className="mt-0.5 shrink-0">
          {checking || getting ? <Spinner size={10} label={getting ? 'Downloading' : 'Checking'} /> : null}
          {tag.label}
        </Badge>
      </header>

      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        {getting && b ? (
          <div className="flex flex-col gap-1.5" data-testid="three-d-tools-progress">
            <ProgressBar builtIn={b} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-fg-muted tabular-nums">{progressText(b)}</span>
              {b.state === 'downloading' ? (
                <Button size="sm" variant="ghost" icon={X} onClick={() => void builtInAction('blender', 'cancel')}>Cancel</Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {b?.state === 'failed' && b.error && !install ? <Note tone="warning">{b.error}</Note> : null}
        {error ? <Note tone="danger">{error}</Note> : null}
        {!install && !getting && !canGetBuiltIn(status) && status.problem && !checking ? <Note tone="warning">{status.problem}</Note> : null}
        {chosenBroken && status.problem ? <Note tone="warning">{status.problem}</Note> : null}

        <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
          {!install && !getting && canGetBuiltIn(status) && !chosenBroken ? (
            <Button size="sm" variant="primary" icon={b?.state === 'failed' ? RotateCw : Download} onClick={() => void builtInAction('blender', 'download')}>
              {b?.state === 'failed' ? 'Try again' : (b?.receivedBytes ?? 0) > 0 ? 'Go on with the download' : 'Download now'}
            </Button>
          ) : null}
          {chosenBroken ? (
            <ChooseButtons status={status} />
          ) : null}
          {install?.source === 'built-in' ? (
            <Button size="sm" variant="ghost" icon={Trash2} loading={busy === 'removing'} onClick={() => setConfirmRemove(true)}>Remove</Button>
          ) : null}
          {!install && !canGetBuiltIn(status) && !b?.version && !checking ? (
            <Button size="sm" icon={Download} onClick={() => void bridge.invoke('connections:openProgramPage', 'blender', 'download')}>Get Blender (free)</Button>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <SettingRow
            label="Let Claude make 3D models"
            hint={status.enabled ? 'Claude makes them when you ask, or when a model helps your game.' : 'Off: Claude doesn’t make 3D models. FBX and OBJ files still convert.'}
            checked={status.enabled}
            onChange={(enabled) => void setOptions('blender', { enabled })}
          />
          <More id="settings.3d-tools" changed={!!status.choice || status.askBeforeRunning}>
            <MoreOptions status={status} onRemove={() => setConfirmRemove(true)} ownReady={ownReady} />
          </More>
        </div>
      </div>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove Foliage’s 3D tools?"
        description={`This frees ${formatBytes(b?.diskBytes ?? 0)}. Models you made stay in your projects. Foliage downloads the tools again when Claude next needs them (it asks first).`}
        confirmLabel="Remove"
        danger
        onConfirm={() => builtInAction('blender', 'remove')}
      />
      <span hidden>{info.name}</span>
    </section>
  )
}

function ChooseButtons({ status }: { status: ProgramStatus }) {
  const choose = useConnectionsStore((s) => s.chooseProgram)
  const busy = useConnectionsStore((s) => s.programBusy.blender ?? null)
  return (
    <>
      <Button size="sm" variant="primary" disabled={busy === 'choosing'} onClick={() => void choose('blender', 'automatic')}>Back to automatic</Button>
      <Button size="sm" variant="ghost" icon={FolderSearch} loading={busy === 'choosing'} onClick={() => void choose('blender', 'pick')}>Choose another…</Button>
      <span hidden>{status.choice}</span>
    </>
  )
}

function MoreOptions({ status, onRemove, ownReady }: { status: ProgramStatus; onRemove: () => void; ownReady: boolean }) {
  const choose = useConnectionsStore((s) => s.chooseProgram)
  const check = useConnectionsStore((s) => s.checkProgram)
  const setOptions = useConnectionsStore((s) => s.setProgramOptions)
  const busy = useConnectionsStore((s) => s.programBusy.blender ?? null)
  const b = status.builtIn
  const offered = !!b && b.state !== 'unavailable'
  const usable = status.candidates.filter((c) => c.usable)
  const value = status.choice === null ? AUTOMATIC : status.choice
  const options = [
    { value: AUTOMATIC, label: offered ? 'Automatic: your Blender if you have one, otherwise Foliage’s' : 'Automatic: the newest Blender on this computer' },
    ...(offered ? [{ value: BUILT_IN_CHOICE, label: `Foliage’s own (Blender ${b!.version})` }] : []),
    ...usable.map((c) => ({ value: c.path, label: `Your Blender ${c.version ?? ''} · ${c.path}` })),
    ...(status.choice && status.choice !== BUILT_IN_CHOICE && !usable.some((c) => c.path === status.choice) ? [{ value: status.choice, label: `Your choice · ${status.choice}` }] : []),
  ]
  const checking = status.state === 'checking' || busy === 'checking'
  return (
    <div className="flex flex-col gap-3 pt-1 pb-1">
      <div className="flex flex-col gap-1.5">
        <Field label="Use">
          <Select
            size="sm"
            value={value}
            options={options}
            onValueChange={(next) => void choose('blender', next === AUTOMATIC ? 'automatic' : next === BUILT_IN_CHOICE ? 'built-in' : { path: next })}
            aria-label="Which Blender Foliage uses"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-0.5 pl-[var(--field-label-width,80px)]">
          <Button size="sm" variant="ghost" icon={FolderSearch} loading={busy === 'choosing'} disabled={checking} onClick={() => void choose('blender', 'pick')}>Choose another…</Button>
          <Button size="sm" variant="ghost" icon={RefreshCw} disabled={checking || busy === 'choosing'} onClick={() => void check('blender')}>
            {checking ? 'Looking…' : 'Check again'}
          </Button>
          {ownReady && status.install?.source !== 'built-in' ? (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={onRemove}>Remove Foliage’s copy ({formatBytes(b?.diskBytes ?? 0)})</Button>
          ) : null}
        </div>
      </div>
      <SettingRow
        label="Ask before running 3D scripts"
        hint={status.askBeforeRunning
          ? '“Edit automatically” asks before the first script in each conversation. “Full auto” never asks.'
          : 'Scripts run without asking. “Ask first” mode still asks, as it does for every action.'}
        checked={status.askBeforeRunning}
        disabled={!status.enabled}
        onChange={(askBeforeRunning) => void setOptions('blender', { askBeforeRunning })}
      />
      <p className="text-xs leading-relaxed text-fg-subtle" data-testid="blender-license">
        Foliage’s 3D tools are Blender, free and open-source software by the Blender Foundation, under the GNU GPL
        {' '}(<LinkButton onClick={() => void bridge.invoke('connections:openProgramPage', 'blender', 'license')}>license</LinkButton>,
        {' '}<LinkButton onClick={() => void bridge.invoke('connections:openProgramPage', 'blender', 'source')}>source code</LinkButton>).
        {' '}The models you make are yours.
      </p>
    </div>
  )
}

function LinkButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="rounded-sm text-accent-hover underline-offset-2 transition-colors duration-100 hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent">
      {children}
    </button>
  )
}
