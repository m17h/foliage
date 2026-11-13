/**
 * Welcome screen, shown while no project is open: product intro, the two
 * primary actions, the recent projects list and the demos.
 */
import { useState } from 'react'
import { CircleAlert, Folder, FolderOpen, FolderPlus, FolderX, X } from 'lucide-react'
import { Badge, Button, IconButton, Spinner, formatShortcut } from '@/components/ui'
import type { RecentProject } from '@shared/project'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { shortcutOf, type CommandId } from './commands'
import { useAppInfo } from './platform'
import { ProductMark } from './ProductMark'
import { DemoCards } from './Demos'
import { useShellStore } from './shell-store'
import { PathText } from './PathText'
import { relativeTime } from './time'

function ShortcutHint({ id }: { id: CommandId }) {
  const shortcut = shortcutOf(id)
  if (!shortcut) return null
  return <span className="text-xs font-normal tabular opacity-60">{formatShortcut(shortcut)}</span>
}

function ErrorBanner() {
  const error = useProjectStore((s) => s.error)
  const clearError = useProjectStore((s) => s.clearError)
  const dialogOpen = useShellStore((s) => s.newProjectOpen)
  // The New Project dialog shows its own errors inline.
  if (!error || dialogOpen) return null
  return (
    <div
      role="alert"
      className="mb-3 flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger-soft py-2.5 pr-1.5 pl-3"
    >
      <CircleAlert size={14} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fg">Could not open the project</p>
        <p className="mt-0.5 text-xs break-words whitespace-pre-wrap text-fg-muted selectable">{error}</p>
      </div>
      <IconButton label="Dismiss" icon={X} tooltip={false} onClick={clearError} />
    </div>
  )
}

function RecentRow({
  item,
  opening,
  disabled,
  onOpen,
}: {
  item: RecentProject
  opening: boolean
  disabled: boolean
  onOpen: (path: string) => void
}) {
  const removeRecent = useProjectStore((s) => s.removeRecent)
  const missing = !item.exists

  return (
    <li className="group/row relative">
      <button
        type="button"
        disabled={disabled || missing}
        onClick={() => onOpen(item.path)}
        aria-label={missing ? `${item.name} (folder missing)` : `Open ${item.name}`}
        className={cn(
          'flex w-full items-center gap-3 rounded-md py-2 pr-3 pl-2.5 text-left transition-colors duration-100 ease-out',
          'hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent',
          opening && 'bg-hover',
        )}
      >
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-raised',
            missing ? 'text-fg-faint' : 'text-fg-subtle',
          )}
          aria-hidden
        >
          {opening ? <Spinner size={14} label={null} /> : missing ? <FolderX size={15} strokeWidth={1.75} /> : <Folder size={15} strokeWidth={1.75} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('truncate text-base font-medium', missing ? 'text-fg-subtle' : 'text-fg')}>{item.name}</span>
            {missing ? <Badge variant="warning">Missing</Badge> : null}
          </span>
          <PathText
            path={item.path}
            className={cn('font-mono text-2xs', missing ? 'text-fg-faint line-through decoration-fg-faint/60' : 'text-fg-subtle')}
          />
        </span>
        <span className="shrink-0 text-xs text-fg-subtle tabular group-hover/row:invisible group-focus-within/row:invisible">
          {opening ? 'Opening…' : relativeTime(item.lastOpened)}
        </span>
      </button>
      <div className="absolute top-1/2 right-1.5 -translate-y-1/2 opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100">
        <IconButton
          label="Remove from list"
          icon={X}
          tooltipSide="left"
          disabled={opening}
          onClick={() => void removeRecent(item.path)}
        />
      </div>
    </li>
  )
}

function RecentList() {
  const recent = useProjectStore((s) => s.recent)
  const busy = useProjectStore((s) => s.busy)
  const open = useProjectStore((s) => s.open)
  const [openingPath, setOpeningPath] = useState<string | null>(null)
  const handleOpen = (path: string) => {
    setOpeningPath(path)
    void open(path)
  }

  if (recent.length === 0) return <FirstRun />

  return (
    <section aria-labelledby="recent-heading" className="flex min-h-0 flex-col">
      <div className="mb-2 flex items-baseline justify-between pr-3 pl-2.5">
        <h2 id="recent-heading" className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">
          Recent projects
        </h2>
        <span className="text-xs text-fg-faint tabular">{recent.length}</span>
      </div>
      <ul className="-mx-0.5 min-h-0 overflow-y-auto px-0.5">
        {recent.map((item) => (
          <RecentRow
            key={item.path}
            item={item}
            opening={busy && openingPath === item.path}
            disabled={busy}
            onOpen={handleOpen}
          />
        ))}
      </ul>
    </section>
  )
}

const FIRST_RUN_STEPS = [
  {
    title: 'Create a project',
    body: 'A plain folder of scenes, assets and code that agents can read and edit.',
  },
  {
    title: 'Describe what you want',
    body: 'The agent builds it while you watch the viewport update live.',
  },
  {
    title: 'Adjust anything',
    body: 'Select, move and tweak entities directly. Every change can be undone.',
  },
]

function FirstRun() {
  return (
    <section aria-label="Getting started" className="flex flex-col">
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-fg-subtle uppercase">How it works</h2>
      <ol className="flex flex-col rounded-lg border border-line bg-panel">
        {FIRST_RUN_STEPS.map((step, index) => (
          <li key={step.title} className={cn('flex gap-3 px-4 py-3.5', index > 0 && 'border-t border-line')}>
            <span
              className="flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong text-2xs font-semibold text-fg-muted tabular"
              aria-hidden
            >
              {index + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">{step.title}</p>
              <p className="mt-0.5 text-xs text-fg-subtle">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 px-1 text-xs text-fg-faint">Projects you create or open will be listed here.</p>
    </section>
  )
}

export function Welcome() {
  const busy = useProjectStore((s) => s.busy)
  const openWithPicker = useProjectStore((s) => s.openWithPicker)
  const setNewProjectOpen = useShellStore((s) => s.setNewProjectOpen)
  const setShortcutsOpen = useShellStore((s) => s.setShortcutsOpen)
  const version = useAppInfo((s) => s.version)

  return (
    <main className="relative min-h-0 flex-1 overflow-y-auto bg-app">
      <div className="mx-auto flex min-h-full w-full max-w-[880px] flex-col justify-center gap-10 px-10 py-10">
        <div className="grid w-full grid-cols-[minmax(240px,300px)_minmax(0,1fr)] items-start gap-14">
          {/* Intro and primary actions */}
          <div className="flex flex-col">
            <div className="mb-5 flex size-11 items-center justify-center rounded-xl border border-line bg-panel">
              <ProductMark size={24} />
            </div>
            <h1 className="text-xl font-semibold text-fg">Agentic Game Engine</h1>
            <p className="mt-1.5 text-sm text-fg-subtle">
              Build games with coding agents. Describe what you want, then watch and adjust the world live.
            </p>

            <div className="mt-7 flex flex-col gap-2">
              <Button
                variant="primary"
                size="lg"
                icon={FolderPlus}
                fullWidth
                disabled={busy}
                onClick={() => setNewProjectOpen(true)}
              >
                <span className="flex-1 text-left">New project</span>
                <ShortcutHint id="file.newProject" />
              </Button>
              <Button
                size="lg"
                icon={FolderOpen}
                fullWidth
                disabled={busy}
                onClick={() => void openWithPicker()}
              >
                <span className="flex-1 text-left">Open project…</span>
                <ShortcutHint id="file.openProject" />
              </Button>
            </div>

            <div className="mt-7 flex items-center gap-3 text-xs text-fg-faint">
              <button
                type="button"
                className="rounded-sm text-fg-subtle transition-colors hover:text-fg"
                onClick={() => setShortcutsOpen(true)}
              >
                Keyboard shortcuts
              </button>
              {version ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="tabular">Version {version}</span>
                </>
              ) : null}
            </div>
          </div>

          {/* Recents */}
          {/* Room is left below for the demos. */}
          <div className="flex max-h-[max(280px,calc(100vh-var(--titlebar-height)-300px))] min-h-0 flex-col pt-1">
            <ErrorBanner />
            <RecentList />
          </div>
        </div>

        <DemoCards />
      </div>
    </main>
  )
}
