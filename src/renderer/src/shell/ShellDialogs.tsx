/** Keyboard shortcuts reference and About dialogs (Help menu). */
import { Dialog, DialogContent, Kbd } from '@/components/ui'
import { COMMANDS, getCommand, type CommandCategory, type CommandId } from './commands'
import { useAppInfo } from './platform'
import { ProductMark } from './ProductMark'
import { useShellStore } from './shell-store'
import { viewportKeyGroups } from './shortcut-table'

const CATEGORY_ORDER: CommandCategory[] = ['Play', 'Tools', 'View', 'Agent', 'Edit', 'Screens', 'Panels', 'File', 'Help']

const CATEGORY_TITLES: Record<CommandCategory, string> = {
  Tools: 'Tools',
  Edit: 'Edit',
  View: 'Viewport',
  Play: 'Play the game',
  Screens: 'Screens',
  Panels: 'Show / hide panels',
  Agent: 'AI',
  File: 'Project',
  Help: 'Help',
}

function groupedCommands() {
  const groups = new Map<CommandCategory, CommandId[]>()
  for (const id of Object.keys(COMMANDS) as CommandId[]) {
    const command = getCommand(id)
    if (!command.keys?.length) continue
    const list = groups.get(command.category) ?? []
    list.push(id)
    groups.set(command.category, list)
  }
  return CATEGORY_ORDER.filter((c) => groups.has(c)).map((category) => ({ category, ids: groups.get(category) ?? [] }))
}

function ShortcutRow({ id }: { id: CommandId }) {
  const command = getCommand(id)
  return (
    <li className="flex h-7 items-center justify-between gap-3">
      <span className="truncate text-sm text-fg-muted">{command.label.replace(/…$/, '')}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        {(command.keys ?? []).map((keys, index) => (
          <span key={keys} className="flex items-center gap-1.5">
            {index > 0 ? <span className="text-2xs text-fg-faint">or</span> : null}
            <Kbd keys={keys} />
          </span>
        ))}
      </span>
    </li>
  )
}

export function ShortcutsDialog() {
  const open = useShellStore((s) => s.shortcutsOpen)
  const setOpen = useShellStore((s) => s.setShortcutsOpen)
  const groups = groupedCommands()
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title="Keyboard shortcuts"
        size="lg"
        onOpenAutoFocus={(event) => {
          // Nothing to type here: keep focus on the dialog itself instead of ringing the close button.
          event.preventDefault()
          ;(event.currentTarget as HTMLElement | null)?.focus()
        }}
      >
        <div className="columns-2 gap-x-8">
          {groups.map(({ category, ids }) => (
            <section key={category} aria-labelledby={`shortcuts-${category}`} className="mb-5 break-inside-avoid">
              <h3
                id={`shortcuts-${category}`}
                className="mb-1 border-b border-line pb-1.5 text-2xs font-semibold tracking-wide text-fg-subtle uppercase"
              >
                {CATEGORY_TITLES[category]}
              </h3>
              <ul>
                {ids.map((id) => (
                  <ShortcutRow key={id} id={id} />
                ))}
              </ul>
            </section>
          ))}
          {/* Keys that work while something is going on in the viewport (shortcut-table.ts). */}
          <section aria-labelledby="shortcuts-viewport" className="mb-5 break-inside-avoid">
            <h3 id="shortcuts-viewport" className="mb-1 border-b border-line pb-1.5 text-2xs font-semibold tracking-wide text-fg-subtle uppercase">
              While you work in the viewport
            </h3>
            {viewportKeyGroups().map((group) => (
              <div key={group.when}>
                <p className="pt-1.5 text-xs text-fg-faint">{group.when}</p>
                <ul>
                  {group.keys.map((k) => (
                    <li key={`${k.keys}-${k.label}`} className="flex h-7 items-center justify-between gap-3">
                      <span className="truncate text-sm text-fg-muted">{k.label}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <Kbd keys={k.keys} />
                        {k.also ? <Kbd keys={k.also} /> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        </div>
        <p className="text-xs text-fg-faint">
          Single-key shortcuts are ignored while typing in a text field.
        </p>
      </DialogContent>
    </Dialog>
  )
}

export function AboutDialog() {
  const open = useShellStore((s) => s.aboutOpen)
  const setOpen = useShellStore((s) => s.setAboutOpen)
  const info = useAppInfo((s) => s.info)
  const platformName =
    info?.platform === 'darwin' ? 'macOS' : info?.platform === 'win32' ? 'Windows' : info?.platform === 'linux' ? 'Linux' : '—'
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="About" size="sm">
        <div className="flex items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-panel">
            <ProductMark size={24} />
          </div>
          <div className="min-w-0">
            <p className="text-md font-semibold text-fg">Foliage</p>
            <p className="text-xs text-fg-subtle selectable">
              Version {info?.version ?? '—'} · {platformName}
              {info?.dev ? ' · Development build' : ''}
            </p>
          </div>
        </div>
        <p className="mt-4 text-sm text-fg-muted">
          An AI-first game editor: coding agents build the game while you watch and adjust the world live.
        </p>
      </DialogContent>
    </Dialog>
  )
}
