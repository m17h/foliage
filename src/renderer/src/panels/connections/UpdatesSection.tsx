/**
 * Settings → Updates: the version that is running, whether there is a newer
 * one, and the one action that fits (Download update, Cancel, Restart and
 * install). On macOS the download page opens instead.
 */
import { useEffect } from 'react'
import { Download, ExternalLink, RefreshCw, RotateCw, X } from 'lucide-react'
import { formatBytes } from '@shared/blender'
import { releasePage, type UpdateState } from '@shared/updates'
import { Button, ProgressBar, Spinner, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { ProductMark } from '@/shell/ProductMark'
import { relativeTime } from '@/shell/time'
import { Note } from './ConnectionCard'
import { UPDATE_TOAST, useUpdates } from './updates'

const run = (channel: 'updates:check' | 'updates:download' | 'updates:cancel' | 'updates:install') => void bridge.invoke(channel).catch(() => undefined)

/** The card's two lines: where things stand, and what goes with it. */
function words({ phase, how, version, latest, checkedAt }: UpdateState): [headline: string, detail: string] {
  const checked = checkedAt ? ` · Last checked ${relativeTime(checkedAt)}` : ''
  if (how === 'none') return [`Foliage ${version}`, 'This is a development copy, which doesn’t update itself.']
  if (phase === 'checking' && !latest) return ['Checking for updates…', `You have version ${version}`]
  if (phase === 'current') return ['Foliage is up to date', `Version ${version}${checked}`]
  if (!latest) return [`Foliage ${version}`, 'Not checked for updates yet']
  if (phase === 'downloading') return [`Downloading Foliage ${latest.version}`, 'You can keep working while it downloads.']
  if (phase === 'ready') return [`Foliage ${latest.version} is ready to install`, 'Foliage saves your work, closes, installs the update and opens again. This takes about a minute.']
  if (phase === 'installing') return [`Installing Foliage ${latest.version}`, 'Foliage closes now and opens again in about a minute.']
  const about = [
    latest.date ? `Released ${new Date(latest.date).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : '',
    latest.size ? formatBytes(latest.size) : '',
  ]
  return [`Foliage ${latest.version} is available`, about.filter(Boolean).join(' · ') || 'A newer version']
}

export function UpdatesSection() {
  const state = useUpdates((s) => s.state)
  // Everything the toast says is here.
  useEffect(() => toast.dismiss(UPDATE_TOAST), [])
  return (
    <div className="flex flex-col gap-5" data-testid="updates" data-phase={state?.phase}>
      <div>
        <h2 className="text-sm font-semibold text-fg">Updates</h2>
        <p className="mt-1 text-sm text-fg-muted">
          {state?.how === 'none'
            ? 'Installed copies of Foliage find, download and install new versions here.'
            : 'Foliage looks for a new version each time it opens. Nothing is downloaded or installed until you choose to.'}
        </p>
      </div>
      {state ? <UpdateCard state={state} /> : null}
    </div>
  )
}

function UpdateCard({ state }: { state: UpdateState }) {
  const { phase, how, latest, percent, error } = state
  const [headline, detail] = words(state)
  const checking = phase === 'checking'
  const canCheck = how !== 'none' && (checking || phase === 'idle' || phase === 'current' || phase === 'available')
  // Looking again keeps what was found on screen.
  const offered = !!latest && (phase === 'available' || checking)
  const size = latest?.size ? ` of ${formatBytes(latest.size)}` : ''
  return (
    <section aria-label="Foliage version" className="rounded-lg border border-line bg-raised p-4">
      <header className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-panel">
          <ProductMark size={24} />
        </div>
        <div role="status" className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-fg" data-testid="updates-headline">{headline}</h3>
          <p className="selectable mt-0.5 text-xs leading-relaxed text-fg-muted">{detail}</p>
          {latest ? <p className="mt-0.5 text-xs text-fg-subtle">You have version {state.version}</p> : null}
        </div>
        {canCheck ? (
          <Button size="sm" icon={RefreshCw} loading={checking} className="mt-1.5 shrink-0" onClick={() => run('updates:check')}>
            Check for updates
          </Button>
        ) : null}
        {phase === 'installing' ? <Spinner size={14} label="Installing" className="mt-2.5 mr-1 shrink-0" /> : null}
      </header>

      <div className="flex flex-col gap-3 pt-3 pl-12 empty:hidden">
        {error ? <Note tone="warning">{error}</Note> : null}
        {phase === 'downloading' ? (
          <div className="flex flex-col gap-1.5">
            <ProgressBar value={percent} label="Download of the update" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-fg-muted tabular-nums">{percent}%{size}</span>
              <Button size="sm" variant="ghost" icon={X} onClick={() => run('updates:cancel')}>Cancel</Button>
            </div>
          </div>
        ) : null}
        {latest && (offered || phase === 'ready') ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {how === 'page' ? (
              // The page also says what is new.
              <Button size="sm" variant="primary" trailingIcon={ExternalLink} asChild>
                <a href={releasePage(latest.version)} target="_blank" rel="noreferrer noopener">Open download page</a>
              </Button>
            ) : (
              <>
                {phase === 'ready'
                  ? <Button size="sm" variant="primary" icon={RotateCw} onClick={() => run('updates:install')}>Restart and install</Button>
                  : <Button size="sm" variant="primary" icon={Download} disabled={checking} onClick={() => run('updates:download')}>Download update</Button>}
                <Button size="sm" variant="ghost" trailingIcon={ExternalLink} asChild>
                  <a href={releasePage(latest.version)} target="_blank" rel="noreferrer noopener">What’s new</a>
                </Button>
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}
