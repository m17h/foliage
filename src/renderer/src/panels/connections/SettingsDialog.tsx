/**
 * Settings (File → Settings…, Mod+,): app-wide preferences that belong to the
 * user, not to a project. Sections are listed on the left; Connections is the
 * first, Experimental (features still being tried, off by default) the last. A dialog rather than a screen so it works with or without a project
 * open, and stays reachable from the cover screen.
 */
import { FlaskConical, Plug, ShieldCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CONNECTIONS, PROGRAMS } from '@shared/connections'
import { Dialog, DialogContent, Icon, Skeleton, Switch } from '@/components/ui'
import { useAppSettings } from '@/lib/app-settings'
import { setAppSettings } from '@/lib/app-settings-sync'
import { cn } from '@/lib/cn'
import { ConnectionCard } from './ConnectionCard'
import { ProgramCard } from './ProgramCard'
import { useConnectionsStore, type SettingsSection } from './store'

const SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon }[] = [
  { id: 'connections', label: 'Connections', icon: Plug },
  { id: 'experimental', label: 'Experimental', icon: FlaskConical },
]

/** Connections and programs that only serve splats: listed while splats are switched on. */
const SPLAT_ONLY = new Set<string>(['worldlabs', 'brush', 'colmap'])

function Loading() {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-raised p-4" aria-busy>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-7 w-full" />
    </div>
  )
}

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div>
        <h3 className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">{title}</h3>
        <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>
      </div>
      {children}
    </section>
  )
}

function ConnectionsSection() {
  const state = useConnectionsStore((s) => s.state)
  const splats = useAppSettings((s) => s.settings.experimentalSplats)
  const shown = (id: string) => splats || !SPLAT_ONLY.has(id)
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">Connections</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Optional things outside the engine that the AI can use for what its own tools don’t do. The engine works
          fully without them.
        </p>
      </div>
      <Group title="On this computer" hint="Programs you installed. The engine finds them by itself; nothing to set up.">
        {state ? PROGRAMS.filter((info) => shown(info.id)).map((info) => {
          const status = state.programs?.find((p) => p.id === info.id)
          return status ? <ProgramCard key={info.id} info={info} status={status} /> : null
        }) : <Loading />}
      </Group>
      <Group title="Online services" hint="Each uses a separate account of yours and stays off until you add its token.">
        {state ? (
          CONNECTIONS.filter((info) => shown(info.id)).map((info) => {
            const status = state.connections.find((c) => c.id === info.id)
            return status ? (
              <ConnectionCard key={info.id} info={info} status={status} secure={state.secureStorage} secureProblem={state.secureStorageProblem} />
            ) : null
          })
        ) : <Loading />}
        <p className="flex items-start gap-1.5 text-xs text-fg-subtle">
          <Icon icon={ShieldCheck} size={13} className="mt-px shrink-0" />
          <span>
            Tokens are saved for you on this computer, encrypted by your system, and never in your projects. The AI
            never sees them.
          </span>
        </p>
      </Group>
    </div>
  )
}

function ExperimentalSection() {
  const splats = useAppSettings((s) => s.settings.experimentalSplats)
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">Experimental</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Features that are still being tried out. They are off unless you switch them on, and may change or go away.
        </p>
      </div>
      <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-raised p-4">
        <Switch
          label={<span className="font-medium text-fg">Experimental: Gaussian splats</span>}
          checked={splats}
          onCheckedChange={(on) => void setAppSettings({ experimentalSplats: on })}
          className="w-full"
        />
        <p className="text-xs text-fg-subtle">
          Photographic places and objects made of soft points: add splat files, turn a scene into a splat, make one
          from photos or a prompt, and walk around in it. On: they appear in Add, Find and Make, and the AI can make
          and use them. Off: they are hidden, but splats already in your projects still show and play. The AI picks
          up a change from your next message.
        </p>
      </div>
    </div>
  )
}

export function SettingsDialog() {
  const open = useConnectionsStore((s) => s.open)
  const section = useConnectionsStore((s) => s.section)
  const setOpen = useConnectionsStore((s) => s.setOpen)
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(next)}>
      <DialogContent
        title="Settings"
        size="lg"
        className="max-w-180"
        bodyClassName="flex flex-col overflow-hidden px-0 pb-0"
        onOpenAutoFocus={(event) => {
          // Straight to the token field when there is one to fill; otherwise the dialog itself.
          // The section stays scrolled to the top (programs come first).
          event.preventDefault()
          const root = event.currentTarget as HTMLElement | null
          const field = root?.querySelector<HTMLInputElement>('input[id^="token-"]:not(:disabled)')
          ;(field ?? root)?.focus({ preventScroll: true })
          requestAnimationFrame(() => { const pane = root?.querySelector('[data-settings-section]'); if (pane) pane.scrollTop = 0 })
        }}
      >
        <div className="flex min-h-0 flex-1 border-t border-line">
          {/* The list of sections appears once there is more than one. */}
          {SECTIONS.length > 1 ? (
          <nav aria-label="Settings sections" className="w-40 shrink-0 border-r border-line bg-panel/50 p-2">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={section === item.id ? 'page' : undefined}
                onClick={() => setOpen(true, item.id)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors duration-100 ease-out',
                  section === item.id ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
                )}
              >
                <Icon icon={item.icon} size={14} className="shrink-0" />
                {item.label}
              </button>
            ))}
          </nav>
          ) : null}
          <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4" data-settings-section={section}>
            {section === 'connections' ? <ConnectionsSection /> : null}
            {section === 'experimental' ? <ExperimentalSection /> : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
