/**
 * The scene viewport. A thin React shell around `ViewportEngine`, which
 * does all the work imperatively (plain three.js, render on demand). The
 * engine registers itself as the global `ViewportHandle` while mounted.
 *
 * In the flat 2D view a right click (without dragging) opens a context
 * menu with the arrange and edit commands; the engine dispatches the
 * `contextmenu` event only then, so right-drag panning never opens it.
 *
 * StrictMode-safe: every mount creates a fresh engine (with its own canvas)
 * and every unmount disposes it completely.
 */
import { useEffect, useRef, useState } from 'react'
import { BringToFront, Copy, ScanSearch, SendToBack, Trash2 } from 'lucide-react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui'
import { canRun, getCommand, runCommand, shortcutOf, type CommandId } from '@/shell/commands'
import { ViewportEngine } from './engine/ViewportEngine'
import { registerViewportHandle } from './handle'
import { DEV_HOOKS } from '@/lib/dev-hooks'

const MENU: Array<{ id: CommandId; icon?: typeof Copy; danger?: boolean } | 'separator'> = [
  { id: 'arrange.front', icon: BringToFront },
  { id: 'arrange.forward' },
  { id: 'arrange.backward' },
  { id: 'arrange.back', icon: SendToBack },
  'separator',
  { id: 'view.frameSelection', icon: ScanSearch },
  { id: 'edit.duplicate', icon: Copy },
  { id: 'edit.delete', icon: Trash2, danger: true },
]

function ViewportMenu() {
  return (
    <ContextMenuContent className="min-w-52">
      {MENU.map((item, index) =>
        item === 'separator' ? (
          <ContextMenuSeparator key={`sep-${index}`} />
        ) : (
          <ContextMenuItem
            key={item.id}
            icon={item.icon}
            danger={item.danger}
            shortcut={shortcutOf(item.id)}
            disabled={!canRun(item.id)}
            onSelect={() => runCommand(item.id)}
          >
            {getCommand(item.id).label}
          </ContextMenuItem>
        ),
      )}
    </ContextMenuContent>
  )
}

export function Viewport() {
  const containerRef = useRef<HTMLDivElement>(null)
  // Re-render the menu each time it opens so enabled states are current.
  const [, setMenuOpen] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const engine = new ViewportEngine(container)
    const unregister = registerViewportHandle(engine)
    // For scripted checks (scripts/shot.mjs): positions, render counts, benchmarks.
    const debug = window as unknown as { __ageViewport?: ViewportEngine }
    if (DEV_HOOKS) debug.__ageViewport = engine
    return () => {
      unregister()
      if (debug.__ageViewport === engine) delete debug.__ageViewport
      engine.dispose()
    }
  }, [])

  return (
    <ContextMenu onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild>
        <div
          ref={containerRef}
          className="relative h-full w-full min-h-0 min-w-0 overflow-hidden bg-app select-none"
          data-testid="viewport"
        />
      </ContextMenuTrigger>
      <ViewportMenu />
    </ContextMenu>
  )
}
