/**
 * Demos: finished little games to play, take apart and change. The cards on
 * the Welcome screen, the File menu's Open Demo items, and the question asked
 * when the user already has a copy of the demo they open (open that copy, or
 * start a fresh one: an edited copy is never overwritten).
 */
import { useRef, useState } from 'react'
import { Gamepad2, Play } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  Spinner,
} from '@/components/ui'
import { DEMOS, demoInfo, type DemoCopy, type DemoId, type DemoInfo } from '@shared/demos'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { projectStore, useProjectStore } from '@/store/project'
import { PathText } from './PathText'
import { shellStore, useShellStore } from './shell-store'

/** Card pictures: src/demos/<id>/preview.jpg (not part of the copied project). */
const PREVIEWS = import.meta.glob<string>('../../../demos/*/preview.jpg', { eager: true, import: 'default', query: '?url' })
const previewOf = (id: DemoId): string | null => PREVIEWS[`../../../demos/${id}/preview.jpg`] ?? null

/**
 * Opens a demo: asks first when the user already has a copy of it (see
 * `DemoCopyDialog`), otherwise makes a fresh copy and opens it.
 */
export async function openDemo(demo: DemoId): Promise<void> {
  const projects = projectStore.getState()
  if (projects.busy) return
  let copy: DemoCopy | null = null
  try {
    copy = await bridge.invoke('project:findDemoCopy', demo)
  } catch {
    copy = null
  }
  if (copy) shellStore.getState().setDemoPrompt({ demo, copy })
  else await projects.copyDemo(demo)
}

const modeLabel = (demo: DemoInfo) => (demo.mode === '2d' ? '2D' : '3D')

function DemoPicture({ demo, opening }: { demo: DemoInfo; opening: boolean }) {
  const src = previewOf(demo.id)
  return (
    <span className="relative aspect-video w-full shrink-0 overflow-hidden rounded-md border border-line bg-raised" aria-hidden>
      {src ? (
        <img src={src} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-fg-faint">
          <Gamepad2 size={18} strokeWidth={1.5} />
        </span>
      )}
      <span className="absolute top-1 right-1 rounded bg-overlay/90">
        <Badge>{modeLabel(demo)}</Badge>
      </span>
      <span
        className={cn(
          'absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity duration-150 ease-out',
          opening ? 'opacity-100' : 'opacity-0 group-hover/demo:opacity-100 group-focus-visible/demo:opacity-100',
        )}
      >
        <span className="flex size-8 items-center justify-center rounded-full border border-line-strong bg-overlay/90 text-fg shadow-popover">
          {opening ? <Spinner size={14} label={null} /> : <Play size={13} strokeWidth={1.75} fill="currentColor" className="translate-x-px" />}
        </span>
      </span>
    </span>
  )
}

function DemoCard({ demo, opening, disabled, onOpen }: { demo: DemoInfo; opening: boolean; disabled: boolean; onOpen: () => void }) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={onOpen}
        aria-label={`Play the ${demo.title} demo (${modeLabel(demo)}): ${demo.description}`}
        className={cn(
          'group/demo flex size-full flex-col items-stretch gap-2 rounded-lg border border-line bg-panel p-2 text-left',
          'transition-colors duration-100 ease-out hover:border-line-strong hover:bg-hover disabled:cursor-default',
          !opening && 'disabled:hover:border-line disabled:hover:bg-panel',
          opening && 'border-line-strong bg-hover',
        )}
      >
        <DemoPicture demo={demo} opening={opening} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-medium text-fg">{demo.title}</span>
          <span className="line-clamp-3 text-xs text-fg-subtle">{opening ? 'Opening…' : demo.description}</span>
        </span>
      </button>
    </li>
  )
}

/** The Demos section of the Welcome screen. */
export function DemoCards() {
  const busy = useProjectStore((s) => s.busy)
  const [opening, setOpening] = useState<DemoId | null>(null)
  const open = async (id: DemoId) => {
    setOpening(id)
    try {
      await openDemo(id)
    } finally {
      setOpening(null)
    }
  }
  return (
    <section aria-labelledby="demos-heading" className="flex flex-col">
      <div className="mb-2 flex items-baseline justify-between gap-4 px-1">
        <h2 id="demos-heading" className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">
          Demos
        </h2>
        <p className="truncate text-xs text-fg-faint">Finished games to play and take apart. Each opens as your own copy.</p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
        {DEMOS.map((demo) => (
          <DemoCard
            key={demo.id}
            demo={demo}
            opening={opening === demo.id && busy}
            disabled={busy || opening !== null}
            onOpen={() => void open(demo.id)}
          />
        ))}
      </ul>
    </section>
  )
}

/** File menu: Open Demo, with one item per demo. */
export function DemoSubmenu() {
  const busy = useProjectStore((s) => s.busy)
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={Gamepad2} disabled={busy}>
        Open demo
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-96">
        {DEMOS.map((demo) => (
          <DropdownMenuItem key={demo.id} onSelect={() => void openDemo(demo.id)}>
            <span className="flex min-w-0 items-center gap-2">
              <span className="shrink-0">{demo.title}</span>
              <Badge>{modeLabel(demo)}</Badge>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** Asked when opening a demo the user already has a copy of. */
export function DemoCopyDialog() {
  const prompt = useShellStore((s) => s.demoPrompt)
  const setPrompt = useShellStore((s) => s.setDemoPrompt)
  const busy = useProjectStore((s) => s.busy)
  const currentPath = useProjectStore((s) => s.project?.path ?? null)
  const [action, setAction] = useState<'open' | 'fresh' | null>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const info = prompt ? demoInfo(prompt.demo) : null

  const run = async (kind: 'open' | 'fresh') => {
    if (!prompt || busy) return
    // Already open: nothing to do.
    if (kind === 'open' && prompt.copy.path === currentPath) return setPrompt(null)
    setAction(kind)
    try {
      const projects = projectStore.getState()
      await (kind === 'open' ? projects.open(prompt.copy.path) : projects.copyDemo(prompt.demo))
    } finally {
      setAction(null)
      // Failures show on the Welcome screen or as a toast.
      setPrompt(null)
    }
  }

  return (
    <Dialog
      open={prompt !== null}
      onOpenChange={(open) => {
        if (!open && !busy) setPrompt(null)
      }}
    >
      <DialogContent
        title={info ? `Open ${info.title}` : 'Open demo'}
        onOpenAutoFocus={(event) => {
          // Enter opens the user's copy: the choice that changes nothing.
          event.preventDefault()
          openButton.current?.focus()
        }}
        description="You already have a copy of this demo. Open it to carry on where you left off, or start over with a fresh copy."
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setPrompt(null)}>
              Cancel
            </Button>
            <Button disabled={busy && action !== 'fresh'} loading={action === 'fresh'} onClick={() => void run('fresh')}>
              Start a fresh copy
            </Button>
            <Button ref={openButton} variant="primary" disabled={busy && action !== 'open'} loading={action === 'open'} onClick={() => void run('open')}>
              Open my copy
            </Button>
          </>
        }
      >
        {prompt ? (
          <div className="flex flex-col gap-2">
            <div className="rounded-md border border-line bg-panel px-3 py-2">
              <p className="text-2xs font-medium tracking-wide text-fg-faint uppercase">Your copy</p>
              <PathText path={prompt.copy.path} className="mt-0.5 font-mono text-xs text-fg-muted selectable" />
            </div>
            <p className="text-xs text-fg-subtle">A fresh copy goes in a new folder next to it. Your copy stays as it is.</p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
