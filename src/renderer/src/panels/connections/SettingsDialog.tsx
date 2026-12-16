/**
 * Settings (File → Settings…, Mod+,): app-wide preferences that belong to the
 * user, not to a project. Sections are listed on the left: 3D tools (Blender,
 * `ThreeDToolsSection.tsx`), Connections (art services), AI accounts and Updates
 * of Foliage itself. A dialog rather than a screen so it works with or without a
 * project open, and stays reachable from the cover screen.
 */
import { Box, CircleArrowUp, MessagesSquare, Plug, ShieldCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CONNECTIONS } from '@shared/connections'
import { Dialog, DialogContent, Icon, Skeleton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { AiAccountsSection } from './AiAccountsSection'
import { ConnectionCard } from './ConnectionCard'
import { ThreeDToolsSection } from './ThreeDToolsSection'
import { UpdatesSection } from './UpdatesSection'
import { useConnectionsStore, type SettingsSection } from './store'

const SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon }[] = [
  { id: '3d-tools', label: '3D tools', icon: Box },
  { id: 'connections', label: 'Connections', icon: Plug },
  { id: 'ai-accounts', label: 'AI accounts', icon: MessagesSquare },
  { id: 'updates', label: 'Updates', icon: CircleArrowUp },
]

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
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">Connections</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Online art services the AI can use, with your own account, for what Foliage’s own tools don’t do.
          Foliage works fully without them.
        </p>
      </div>
      <Group title="Online services" hint="Each uses a separate account of yours and stays off until you add its token.">
        {state ? (
          CONNECTIONS.map((info) => {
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
          // The section stays scrolled to the top.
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
            {section === 'ai-accounts' ? <AiAccountsSection /> : section === 'connections' ? <ConnectionsSection /> : section === 'updates' ? <UpdatesSection /> : <ThreeDToolsSection />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
