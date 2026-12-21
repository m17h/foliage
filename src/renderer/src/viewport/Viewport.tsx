/**
 * The scene viewport. A thin React shell around `ViewportEngine`, which
 * does all the work imperatively (plain three.js, render on demand). The
 * engine registers itself as the global `ViewportHandle` while mounted.
 *
 * In the flat 2D view a right click (without dragging) opens a context
 * menu with the arrange and edit commands; the engine dispatches the
 * `contextmenu` event only then, so right-drag panning never opens it.
 *
 * Files dragged in from the file manager show a hint while over the view;
 * the engine imports them into assets/ and places them where they land.
 *
 * StrictMode-safe: every mount creates a fresh engine (with its own canvas)
 * and every unmount disposes it completely.
 */
import { useEffect, useRef, useState } from 'react'
import { BringToFront, ClipboardPaste, Copy, CopyPlus, Import, ScanSearch, SendToBack, Trash2 } from 'lucide-react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, ICON_STROKE } from '@/components/ui'
import { cn } from '@/lib/cn'
import { isFileManagerDrag } from '@/panels/assets/import'
import { canRun, getCommand, runCommand, shortcutOf, type CommandId } from '@/shell/commands'
import { ViewportEngine } from './engine/ViewportEngine'
import { registerViewportHandle } from './handle'
import { setViewportSize } from './overlay-zones'
import { trackViewportPointer } from './pointer'
import { CharacterTryOverlay } from './CharacterTryOverlay'
import { SequenceFadeOverlay } from '@/sequences/FadeOverlay'
import { TransitionLayer } from '@/transitions/TransitionLayer'
import { ScreensPreview } from '@/screens-preview/ScreensPreview'
import { OverlayBoundary } from '@/shell/PanelBoundary'
import { WayOutNotice } from './way-out/WayOutNotice'
import { startWayOutNotices } from './way-out/notice'
import { TerrainOverlay } from '@/terrain/TerrainOverlay'
import { PaintBar } from '@/surfaces/PaintBar'
import { NewTerrainDialog } from '@/terrain/NewTerrainDialog'
import { NewTilemapDialog } from '@/tilemap/NewTilemapDialog'
import { PaletteDialog } from '@/palette/PaletteDialog'
import { TileOverlay } from '@/tilemap/TileOverlay'
import { EffectPicker } from '@/effects/EffectPicker'
import { KitPicker } from '@/kit2d/KitPicker'
import { SetDialog } from '@/kit2d/SetDialog'
import { SoundPicker } from '@/sound/SoundPicker'
import { SoundRingHandle } from '@/sound/RingHandle'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { useEditorStore } from '@/store/editor'
import { DuplicateItems } from '@/duplicate/DuplicateItems'
import { ObjectMenuItems } from '@/world/ui/ObjectMenu'
import { WorldOverlays } from '@/world/ui/WorldOverlays'
import { LightHandles2D } from '@/layers2d/LightHandles'

const MENU: Array<{ id: CommandId; icon?: typeof Copy; danger?: boolean } | 'separator'> = [
  { id: 'arrange.front', icon: BringToFront },
  { id: 'arrange.forward' },
  { id: 'arrange.backward' },
  { id: 'arrange.back', icon: SendToBack },
  'separator',
  { id: 'view.frameSelection', icon: ScanSearch },
  { id: 'edit.copy', icon: Copy },
  { id: 'edit.paste', icon: ClipboardPaste },
  { id: 'edit.duplicate', icon: CopyPlus },
  { id: 'edit.delete', icon: Trash2, danger: true },
]

function ViewportMenu() {
  const flat = useEditorStore((st) => st.viewMode === '2d')
  return (
    <ContextMenuContent className="min-w-52">
      {/* Sprite draw order is a 2D matter; 3D starts at Frame selection. */}
      {(flat ? MENU : MENU.slice(MENU.indexOf('separator') + 1)).map((item, index) =>
        item === 'separator' ? (
          <ContextMenuSeparator key={`sep-${index}`} />
        ) : item.id === 'edit.duplicate' ? (
          <DuplicateItems key={item.id} menu="context" />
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
      <ObjectMenuItems where="viewport" />
    </ContextMenuContent>
  )
}

export function Viewport() {
  const containerRef = useRef<HTMLDivElement>(null)
  // Re-render the menu each time it opens so enabled states are current.
  const [, setMenuOpen] = useState(false)
  const [fileDrag, setFileDrag] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const engine = new ViewportEngine(container)
    const unregister = registerViewportHandle(engine)
    // The floating things over the view lay themselves out from its size (overlay-zones.ts).
    const sizes = new ResizeObserver(() => setViewportSize(container.clientWidth, container.clientHeight))
    sizes.observe(container)
    // Paste puts things where the pointer is (world/clipboard.ts).
    const stopPointer = trackViewportPointer(container)
    // After a hand edit that opens a way out of a closed play area: a notice (way-out/notice.ts).
    const stopWayOut = startWayOutNotices({ scene: () => engine.wayOutScene(), doc: () => engine.shownDoc() })
    setViewportSize(container.clientWidth, container.clientHeight)
    // For scripted checks (scripts/shot.mjs): positions, render counts, benchmarks.
    const debug = window as unknown as { __foliageViewport?: ViewportEngine }
    if (DEV_HOOKS) debug.__foliageViewport = engine
    return () => {
      sizes.disconnect()
      stopPointer()
      stopWayOut()
      unregister()
      if (debug.__foliageViewport === engine) delete debug.__foliageViewport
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
          // Where the world is drawn (tags/surfaces.ts); the panel around it has the same test id.
          data-world-view=""
          // The engine handles the drop itself; these only drive the hint.
          onDragOver={(event) => {
            if (isFileManagerDrag(event.dataTransfer)) setFileDrag(true)
          }}
          onDragLeave={(event) => {
            const next = event.relatedTarget
            if (!(next instanceof Node && event.currentTarget.contains(next))) setFileDrag(false)
          }}
          onDrop={() => setFileDrag(false)}
        >
          <div
            aria-hidden={!fileDrag}
            className={cn(
              'pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-150',
              'shadow-[inset_0_0_0_2px_var(--color-accent-line)]',
              fileDrag ? 'opacity-100' : 'opacity-0',
            )}
            data-testid="viewport-file-drop"
          >
            <div className="flex h-8 items-center gap-2 rounded-full border border-line-strong bg-overlay/90 px-3.5 text-sm text-fg-muted shadow-popover backdrop-blur-sm">
              <Import size={14} strokeWidth={ICON_STROKE} aria-hidden className="text-accent-hover" />
              Drop to import into <span className="font-medium text-fg">assets</span> and add to your world
            </div>
          </div>
          <SequenceFadeOverlay />
          <TransitionLayer />
          <OverlayBoundary name="Trying the character">
            <CharacterTryOverlay />
          </OverlayBoundary>
          <OverlayBoundary name="Preview screens">
            <ScreensPreview />
          </OverlayBoundary>
          <OverlayBoundary name="The viewport’s handles">
            <WorldOverlays />
          </OverlayBoundary>
          <WayOutNotice />
          <OverlayBoundary name="The light handles">
            <LightHandles2D />
          </OverlayBoundary>
          <OverlayBoundary name="The terrain tools">
            <TerrainOverlay />
          </OverlayBoundary>
          <OverlayBoundary name="The tile tools">
            <TileOverlay />
          </OverlayBoundary>
          <PaintBar />
          <NewTerrainDialog />
          <NewTilemapDialog />
          <PaletteDialog />
          <EffectPicker />
          <KitPicker />
          <SetDialog />
          <SoundPicker />
          <OverlayBoundary name="The sound handle">
            <SoundRingHandle />
          </OverlayBoundary>
        </div>
      </ContextMenuTrigger>
      <ViewportMenu />
    </ContextMenu>
  )
}
