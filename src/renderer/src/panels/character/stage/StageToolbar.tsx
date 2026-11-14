/**
 * Above the stage: the posing tool, a plain hint of what dragging does,
 * pixels / parts view, overlays, background, facings and zoom.
 */
import { Anchor, Crosshair, Eye, Grid2x2, Hand, Layers, ListTree, Maximize, Move, PanelRight, RotateCw, ZoomIn, ZoomOut, FlipHorizontal2, LayoutGrid } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  SegmentedControl,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { RIG_VIEWS, type RigView } from '@shared/rig/format'
import { viewSource } from '@shared/rig/views'
import { characterStore, useCharacter, type Overlays, type StageBackground, type StageView } from '../character-store'
import type { PoseTool } from '../model/pose-math'
import { useSession } from '../session'
import { STAGE_BACKGROUNDS } from './draw'

const OVERLAYS: { id: keyof Overlays; label: string }[] = [
  { id: 'ground', label: 'Ground line and origin' },
  { id: 'bones', label: 'Bones and joints' },
  { id: 'onion', label: 'Onion skin (frames before and after)' },
  { id: 'bounds', label: 'Part outlines' },
  { id: 'points', label: 'Attachment points' },
  { id: 'filled', label: 'Invented pixels (from a split)' },
]

/** Arrow glyph rotation for each facing (screen terms). */
const ARROW: Record<RigView, number> = { right: 0, 'down-right': 45, down: 90, 'down-left': 135, left: 180, 'up-left': 225, up: 270, 'up-right': 315 }

export function StageToolbar({ narrow, tight }: { narrow: boolean; tight: boolean }) {
  const s = useSession()
  const tool = useCharacter((st) => st.tool)
  const stageView = useCharacter((st) => st.stageView)
  const overlays = useCharacter((st) => st.overlays)
  const background = useCharacter((st) => st.background)
  const allFacings = useCharacter((st) => st.allFacings)
  const store = characterStore.getState()
  const zoom = s.ui.zoom

  const tools: { value: PoseTool; icon: typeof Hand; tooltip: string; shortcut: string }[] =
    s.mode === 'rest'
      ? [
          { value: 'pose', icon: Hand, tooltip: 'Drag parts to place them; drag the yellow dot to move a joint', shortcut: 'Q' },
          { value: 'move', icon: Move, tooltip: 'Move parts', shortcut: 'W' },
          { value: 'turn', icon: RotateCw, tooltip: 'Turn parts around their joint', shortcut: 'E' },
          { value: 'pivot', icon: Anchor, tooltip: 'Move joints (the point a part turns around) without moving its pixels', shortcut: 'P' },
        ]
      : [
          { value: 'pose', icon: Hand, tooltip: 'Smart posing: drag the body to move it, hands and feet to reach, anything else to turn', shortcut: 'Q' },
          { value: 'move', icon: Move, tooltip: 'Move parts', shortcut: 'W' },
          { value: 'turn', icon: RotateCw, tooltip: 'Turn parts around their joint', shortcut: 'E' },
          { value: 'reach', icon: Crosshair, tooltip: 'Reach: drag a hand or foot and the limb bends to follow', shortcut: 'R' },
        ]
  const shownTool = tools.some((t) => t.value === tool) ? tool : 'pose'

  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-2" role="toolbar" aria-label="Stage">
      {narrow ? (
        <IconButton label="Parts" icon={ListTree} pressed={useCharacter.getState().partsOpen} onClick={() => store.set({ partsOpen: !characterStore.getState().partsOpen })} />
      ) : null}
      <SegmentedControl<PoseTool> value={shownTool} onValueChange={(t) => store.setTool(t)} aria-label="Posing tool" options={tools.map((t) => ({ value: t.value, icon: t.icon, tooltip: t.tooltip, shortcut: t.shortcut }))} />
      <p className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{hint(s.mode, shownTool)}</p>
      {s.views.length ? <FacingSwitcher /> : null}
      {s.views.length > 1 ? (
        <IconButton label={allFacings ? 'Show one facing' : 'Show every facing side by side'} icon={LayoutGrid} pressed={allFacings} onClick={() => store.set({ allFacings: !allFacings })} />
      ) : null}
      <span aria-hidden className="h-4 w-px bg-line" />
      <SegmentedControl<StageView>
        value={stageView}
        onValueChange={(v) => store.set({ stageView: v })}
        aria-label="Stage view"
        options={[
          { value: 'pixels', icon: Grid2x2, tooltip: 'Pixels: exactly what the game shows' },
          { value: 'parts', icon: Layers, tooltip: 'Parts: every piece outlined and easy to grab, with its joints' },
        ]}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Show on the stage" icon={Eye} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          <DropdownMenuLabel>Show</DropdownMenuLabel>
          {OVERLAYS.map((o) => (
            <DropdownMenuCheckboxItem key={o.id} checked={overlays[o.id]} onCheckedChange={(on) => store.setOverlay(o.id, on)} shortcut={o.id === 'onion' ? 'O' : undefined}>
              {o.label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Background</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={background} onValueChange={(v) => store.set({ background: v as StageBackground })}>
            {(Object.keys(STAGE_BACKGROUNDS) as StageBackground[]).map((b) => (
              <DropdownMenuRadioItem key={b} value={b}>
                {STAGE_BACKGROUNDS[b].label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {!tight ? (
        <>
          <span aria-hidden className="h-4 w-px bg-line" />
          <IconButton label="Zoom out" shortcut="-" icon={ZoomOut} onClick={() => store.patchUi(s.path, { zoom: Math.max(1, (zoom ?? 6) - 1) })} />
          <Tooltip content="Fit (double-click empty space)" shortcut="0">
            <button type="button" onClick={() => store.patchUi(s.path, { zoom: null, pan: [0, 0] })} className="h-6 min-w-10 rounded-sm px-1 text-center text-xs text-fg-muted tabular hover:bg-hover hover:text-fg">
              {zoom ? `${zoom}×` : 'Fit'}
            </button>
          </Tooltip>
          <IconButton label="Zoom in" shortcut="+" icon={ZoomIn} onClick={() => store.patchUi(s.path, { zoom: Math.min(96, (zoom ?? 6) + 1) })} />
          <IconButton label="Fit to the stage" shortcut="0" icon={Maximize} onClick={() => store.patchUi(s.path, { zoom: null, pan: [0, 0] })} />
        </>
      ) : null}
      {tight ? (
        <IconButton label="Inspector" icon={PanelRight} pressed={useCharacter.getState().inspectorOpen} onClick={() => store.set({ inspectorOpen: !characterStore.getState().inspectorOpen })} />
      ) : null}
    </div>
  )
}

function hint(mode: 'rest' | 'animate', tool: PoseTool): string {
  if (mode === 'rest') {
    if (tool === 'pivot') return 'Drag a part’s joint to where it should bend; its pixels stay put.'
    if (tool === 'turn') return 'Drag to turn a part at rest. Shift: 15° steps.'
    return 'Click a part, drag to place it. Drag the yellow dot to move its joint.'
  }
  if (tool === 'reach') return 'Drag a hand or foot: the arm or leg bends to follow.'
  if (tool === 'turn') return 'Drag to turn a part around its joint. Shift: 15° steps.'
  if (tool === 'move') return 'Drag to move a part. Arrow keys nudge one pixel.'
  return 'Drag the body to move, hands and feet to reach, anything else to turn. Alt+click picks the part underneath.'
}

/** Compact facing picker: a small compass of the facings this character has, mirrored ones marked. */
function FacingSwitcher() {
  const s = useSession()
  const store = characterStore.getState()
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Direction">
      {RIG_VIEWS.filter((v) => s.views.includes(v)).map((v) => {
        const { mirrored, source } = viewSource(s.doc, v)
        const active = s.view === v
        return (
          <Tooltip key={v} content={mirrored ? `Facing ${v} (drawn by mirroring ${source})` : `Facing ${v}`}>
            <button
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`Facing ${v}${mirrored ? ', mirrored' : ''}`}
              onClick={() => store.patchUi(s.path, { view: v })}
              className={cn(
                'relative flex size-6 items-center justify-center rounded-sm text-fg-muted transition-colors duration-100 hover:bg-hover hover:text-fg',
                active && 'bg-active text-accent',
                mirrored && !active && 'text-fg-faint',
              )}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden style={{ transform: `rotate(${ARROW[v]}deg)` }}>
                <path d="M2 6h7M6.5 3l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {mirrored ? <FlipHorizontal2 size={7} strokeWidth={2.5} aria-hidden className="absolute right-0 bottom-0 text-fg-faint" /> : null}
            </button>
          </Tooltip>
        )
      })}
    </div>
  )
}

