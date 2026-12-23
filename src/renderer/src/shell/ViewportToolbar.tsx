/**
 * Slim 32px control strip above the viewport. It lines up with the 32px
 * panel headers of the neighboring columns and leaves the viewport itself
 * (and its orientation gizmo) unobstructed. Labels collapse to icons as the
 * viewport gets narrower (container queries).
 *
 * Play controls sit in the middle when the toolbar is wide enough for both
 * them and the editing tools, otherwise just before undo / redo (the
 * position depends only on width, never on play state, so nothing jumps
 * when the game starts). While the game runs, the editing tools on
 * the left (which act on the covered editor viewport) give way to the play
 * session status; undo / redo stay, because the scene can still be edited.
 * While it is paused, the tools come back beside the status: they act on
 * the paused game's handles (play/edit), where they always live.
 */
import {
  Box,
  ChevronDown,
  Globe,
  Magnet,
  MousePointer2,
  Move,
  Plus,
  Redo2,
  Rotate3d,
  Scale3d,
  Undo2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  ICON_STROKE,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Switch,
  Tooltip,
} from '@/components/ui'
import { ScreenFiltersMenuItem } from '@/filters/ScreenFiltersMenuItem'
import { cn } from '@/lib/cn'
import { editorStore, useEditorStore, type GridUnit, type TransformTool } from '@/store/editor'
import { usePlayStore } from '@/store/play'
import { usePauseEdit } from '@/play/edit/store'
import { PausedToolbar, PlayToolbarNotes } from '@/play/edit/PausedEdit'
import { sceneStore, useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { useTerrainStore, worldUndoTarget } from '@/terrain/store'
import { useSlidersStore } from '@/sliders/store'
import { useLiveNumbers } from '@/live-numbers/store'
import { useUiDocs } from '@/ui-docs/store'
import { SlidersToolbarButton } from '@/sliders/SlidersPanel'
import { canRun, frameSelection, getCommand, runCommand, shortcutOf, type CommandId } from './commands'
import { effectsPreview } from '@/effects/preview'
import { useToolOptions } from './tool-options'
import { useWorldInFront } from './shell-store'
import { PlayControls, PlaySessionStatus } from './PlayControls'
import { AddMenuItems, addPresetByHand } from './AddMenu'
import { LayersButton } from '@/layers2d/LayersPanel'
import { BrushButton, PlacingOptions, SolidDropsRow } from '@/world/ui/ToolbarControls'

function Divider() {
  return <div className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden />
}

// --- Transform tools ---------------------------------------------------------

const TOOLS: { value: TransformTool; icon: LucideIcon; command: CommandId }[] = [
  { value: 'select', icon: MousePointer2, command: 'tool.select' },
  { value: 'move', icon: Move, command: 'tool.move' },
  { value: 'rotate', icon: Rotate3d, command: 'tool.rotate' },
  { value: 'scale', icon: Scale3d, command: 'tool.scale' },
]

/**
 * Transform tool picker. Built from pressed IconButtons rather than
 * SegmentedControl: the latter's per-item tooltip currently overrides the
 * toggle's `data-state="on"`, hiding the active segment.
 */
function ToolPicker() {
  const tool = useEditorStore((s) => s.tool)
  const setTool = useEditorStore((s) => s.setTool)
  return (
    <div role="group" aria-label="Transform tool" className="flex shrink-0 items-center gap-0.5">
      {TOOLS.map(({ value, icon, command }) => (
        <IconButton
          key={value}
          label={getCommand(command).label}
          icon={icon}
          shortcut={shortcutOf(command)}
          pressed={tool === value}
          onClick={() => setTool(value)}
        />
      ))}
    </div>
  )
}

const SPACE_OPTIONS = [
  { value: 'world', label: 'Global', icon: Globe, tooltip: 'Arrows follow the scene: up is always up', shortcut: 'X' },
  { value: 'local', label: 'Local', icon: Box, tooltip: 'Arrows follow the object as it is turned', shortcut: 'X' },
] as const

/** Which way the move, rotate and scale arrows point (X switches). One step away, in the tool options. */
function SpaceRow() {
  const space = useEditorStore((s) => s.space)
  const setSpace = useEditorStore((s) => s.setSpace)
  return (
    <Field label="Arrows" hint="Global: along the scene. Local: along the object as it is turned. X switches.">
      <SegmentedControl aria-label="Arrow directions" value={space} options={SPACE_OPTIONS} onValueChange={setSpace} fullWidth />
    </Field>
  )
}
// --- Snapping ----------------------------------------------------------------

function SnapControl() {
  const flat = useEditorStore((s) => s.viewMode === '2d')
  return flat ? <Snap2DControl /> : <Snap3DControl />
}

const GRID_UNITS = [
  { value: 'px', label: 'px', tooltip: 'Image pixels, at the pixels per unit most of the scene’s sprites use' },
  { value: 'm', label: 'm', tooltip: 'World units' },
] as const

/**
 * 2D snapping: a grid (in image pixels or world units) and the edges and
 * centers of other objects. Rotation and scale steps are shared with 3D.
 */
function Snap2DControl() {
  const toolOptionsOpen = useToolOptions((s) => s.open)
  const setToolOptionsOpen = useToolOptions((s) => s.setOpen)
  const worldInFront = useWorldInFront()
  const enabled = useEditorStore((s) => s.snap2dEnabled)
  const toGrid = useEditorStore((s) => s.snap2dGrid)
  const toObjects = useEditorStore((s) => s.snap2dObjects)
  const size = useEditorStore((s) => s.grid2dSize)
  const unit = useEditorStore((s) => s.grid2dUnit)
  const snapRotate = useEditorStore((s) => s.snapRotate)
  const snapScale = useEditorStore((s) => s.snapScale)
  const setSnap2d = useEditorStore((s) => s.setSnap2d)
  const setGrid2d = useEditorStore((s) => s.setGrid2d)
  const setSnap = useEditorStore((s) => s.setSnap)
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        label={enabled ? 'Snapping on (hold Ctrl while dragging to move freely)' : 'Snapping off (hold Ctrl while dragging to snap)'}
        icon={Magnet}
        shortcut={shortcutOf('tool.toggleSnap')}
        pressed={enabled}
        onClick={() => setSnap2d({ snap2dEnabled: !enabled })}
      />
      <Popover open={toolOptionsOpen && worldInFront} onOpenChange={setToolOptionsOpen}>
        <Tooltip content="Tool options: snapping, grid and arrow directions">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Tool options"
              className={cn(
                'inline-flex h-6 w-3.5 items-center justify-center rounded-r-md text-fg-subtle',
                'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
              )}
            >
              <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent className="w-64" align="start">
          <div className="flex flex-col gap-2 [--field-label-width:64px]">
            <SpaceRow />
            <div className="flex items-center justify-between border-t border-line pt-2">
              <span className="text-sm font-semibold text-fg">Snapping</span>
              <Switch checked={enabled} onCheckedChange={(value) => setSnap2d({ snap2dEnabled: value })} aria-label="Enable snapping" />
            </div>
            <Field label="Grid">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <NumberField
                  value={size}
                  min={unit === 'px' ? 1 : 0.001}
                  step={unit === 'px' ? 1 : 0.1}
                  precision={unit === 'px' ? 0 : 3}
                  onChange={(value) => setGrid2d({ grid2dSize: value })}
                  className="min-w-0 flex-1"
                  aria-label="Grid size"
                />
                <SegmentedControl
                  aria-label="Grid unit"
                  value={unit}
                  options={GRID_UNITS}
                  onValueChange={(value: GridUnit) =>
                    setGrid2d({ grid2dUnit: value, grid2dSize: value === unit ? size : value === 'px' ? 16 : 1 })
                  }
                />
              </div>
            </Field>
            <div className="flex items-center justify-between gap-2 text-sm text-fg-muted">
              <span>Snap to grid</span>
              <Switch checked={toGrid} onCheckedChange={(value) => setSnap2d({ snap2dGrid: value })} aria-label="Snap to grid" />
            </div>
            <div className="flex items-center justify-between gap-2 text-sm text-fg-muted">
              <span>Snap to objects</span>
              <Switch checked={toObjects} onCheckedChange={(value) => setSnap2d({ snap2dObjects: value })} aria-label="Snap to objects" />
            </div>
            <SolidDropsRow />
            <Field label="Rotate">
              <NumberField
                value={snapRotate}
                min={0.1}
                max={180}
                step={5}
                precision={1}
                unit="°"
                onChange={(value) => setSnap({ snapRotate: value })}
                className="flex-1"
              />
            </Field>
            <Field label="Scale">
              <NumberField
                value={snapScale}
                min={0.001}
                step={0.05}
                precision={3}
                onChange={(value) => setSnap({ snapScale: value })}
                className="flex-1"
              />
            </Field>
            <p className="text-xs leading-4 text-fg-subtle">
              Arrows nudge one pixel, Shift+arrows one grid cell. While dragging, hold Ctrl to invert snapping and Shift to
              lock the axis.
            </p>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function Snap3DControl() {
  const toolOptionsOpen = useToolOptions((s) => s.open)
  const setToolOptionsOpen = useToolOptions((s) => s.setOpen)
  const worldInFront = useWorldInFront()
  const snapEnabled = useEditorStore((s) => s.snapEnabled)
  const snapMove = useEditorStore((s) => s.snapMove)
  const snapRotate = useEditorStore((s) => s.snapRotate)
  const snapScale = useEditorStore((s) => s.snapScale)
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled)
  const setSnap = useEditorStore((s) => s.setSnap)

  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        label={snapEnabled ? 'Snapping on (hold Ctrl while dragging to move freely)' : 'Snapping off (hold Ctrl while dragging to snap)'}
        icon={Magnet}
        shortcut={shortcutOf('tool.toggleSnap')}
        pressed={snapEnabled}
        onClick={() => setSnapEnabled(!snapEnabled)}
      />
      <Popover open={toolOptionsOpen && worldInFront} onOpenChange={setToolOptionsOpen}>
        <Tooltip content="Tool options: snapping and arrow directions">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Tool options"
              className={cn(
                'inline-flex h-6 w-3.5 items-center justify-center rounded-r-md text-fg-subtle',
                'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
              )}
            >
              <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent className="w-64" align="start">
          <div className="flex flex-col gap-2 [--field-label-width:64px]">
            <SpaceRow />
            <PlacingOptions />
            <div className="flex items-center justify-between border-t border-line pt-2">
              <span className="text-sm font-semibold text-fg">Snapping</span>
              <Switch checked={snapEnabled} onCheckedChange={setSnapEnabled} aria-label="Enable snapping" />
            </div>
            <Field label="Move">
              <NumberField
                value={snapMove}
                min={0.001}
                step={0.1}
                precision={3}
                unit="m"
                onChange={(value) => setSnap({ snapMove: value })}
                className="flex-1"
              />
            </Field>
            <Field label="Rotate">
              <NumberField
                value={snapRotate}
                min={0.1}
                max={180}
                step={5}
                precision={1}
                unit="°"
                onChange={(value) => setSnap({ snapRotate: value })}
                className="flex-1"
              />
            </Field>
            <Field label="Scale">
              <NumberField
                value={snapScale}
                min={0.001}
                step={0.05}
                precision={3}
                onChange={(value) => setSnap({ snapScale: value })}
                className="flex-1"
              />
            </Field>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

type ViewChoice = '2d' | 'perspective' | 'orthographic'

/**
 * How the viewport looks at the scene, in one button: "3D ▾" or "2D ▾".
 * Its menu holds the rest of the view: 2D or 3D (and the 3D projection),
 * the grid, framing the selection, resetting the camera, 100% zoom (2D),
 * playing effects, the screen filters' preview and the 2D layers' depth preview. Each has its shortcut,
 * the View menu and Find. The 2 key still flips 2D and 3D.
 */
function ViewControl() {
  const viewMode = useEditorStore((s) => s.viewMode)
  const projection = useEditorStore((s) => s.projection)
  const showGrid = useEditorStore((s) => s.showGrid)
  const effectsAll = effectsPreview((s) => s.all)
  const flat = viewMode === '2d'
  const choice: ViewChoice = flat ? '2d' : projection
  const label = flat ? '2D' : projection === 'perspective' ? '3D' : '3D flat'
  const choose = (value: ViewChoice) => {
    const editor = editorStore.getState()
    if (value === '2d') editor.setViewMode('2d')
    else {
      editor.setProjection(value)
      editor.setViewMode('3d')
    }
  }
  return (
    <DropdownMenu>
      <Tooltip content="View: 2D or 3D, grid, framing" shortcut={shortcutOf('view.toggle2d')}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`View: ${label}`}
            data-testid="toolbar-view"
            className={cn(
              'inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md pr-1 pl-1.5 text-sm text-fg-muted select-none',
              'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
            )}
          >
            {label}
            <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden className="text-fg-subtle" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuRadioGroup value={choice} onValueChange={(value) => choose(value as ViewChoice)}>
          <DropdownMenuRadioItem value="2d">2D</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="perspective">3D</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="orthographic">3D flat (no perspective)</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={showGrid} shortcut={shortcutOf('view.toggleGrid')} onCheckedChange={(on) => editorStore.getState().setShowGrid(on === true)}>
          Show grid
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem inset shortcut={shortcutOf('view.frameSelection')} disabled={!canRun('view.frameSelection')} onSelect={frameSelection}>
          {getCommand('view.frameSelection').label}
        </DropdownMenuItem>
        <DropdownMenuItem inset onSelect={() => runCommand('view.resetCamera')}>
          {getCommand('view.resetCamera').label}
        </DropdownMenuItem>
        {flat ? (
          <DropdownMenuItem inset shortcut={shortcutOf('view.zoomActualSize')} onSelect={() => getViewportHandle()?.zoomToActualSize()}>
            Zoom to 100%
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={effectsAll} onCheckedChange={(on) => effectsPreview.getState().setAll(on === true)}>
          {getCommand('view.playEffects').label}
        </DropdownMenuCheckboxItem>
        <ScreenFiltersMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- Add menu ----------------------------------------------------------------

/** Add: what this kind of scene is made of first; the other kind one step away (see add-items.ts). */
function AddMenu() {
  return (
    <DropdownMenu>
      <Tooltip content="Add an object to the scene">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" icon={Plus} trailingIcon={ChevronDown} aria-label="Add">
            <span className="hidden @min-[480px]:inline">Add</span>
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-52">
        <AddMenuItems menu="dropdown" onPreset={(preset) => addPresetByHand(preset)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- Undo / redo ---------------------------------------------------------------

function HistoryButtons() {
  // Scene edits and terrain strokes share one history (see terrain/store worldUndoTarget).
  // Stamps, not lengths: a full history keeps its length when a step is added.
  useSceneStore((s) => `${s.past.at(-1)?.stamp ?? 0}:${s.future.at(-1)?.stamp ?? 0}`)
  useTerrainStore((s) => `${s.past.at(-1)?.stamp ?? 0}:${s.future.at(-1)?.stamp ?? 0}`)
  useSlidersStore((s) => s.historyVersion)
  useLiveNumbers((s) => `${s.past.at(-1)?.stamp ?? 0}:${s.future.at(-1)?.stamp ?? 0}`)
  useUiDocs((s) => `${s.past.at(-1)?.stamp ?? 0}:${s.future.at(-1)?.stamp ?? 0}`)
  const history = worldUndoTarget()
  const { canUndo, canRedo, undoLabel, redoLabel } = history
  return (
    <div className="hidden shrink-0 items-center gap-0.5 @min-[440px]:flex">
      <IconButton
        label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
        icon={Undo2}
        shortcut={shortcutOf('edit.undo')}
        disabled={!canUndo}
        onClick={() => worldUndoTarget().undo()}
      />
      <IconButton
        label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
        icon={Redo2}
        shortcut={shortcutOf('edit.redo')}
        disabled={!canRedo}
        onClick={() => worldUndoTarget().redo()}
      />
    </div>
  )
}

function EditingTools() {
  return (
    <>
      {/* Make */}
      <AddMenu />
      <Divider />
      {/* Change: the transform tools, the place brush (world/ui/ToolbarControls) and snapping. */}
      <ToolPicker />
      <BrushButton />
      <SnapControl />
      <Divider />
      {/* See: 2D scenes' Layers panel (layers2d), then the view (grid, framing, 2D or 3D). */}
      <LayersButton />
      <ViewControl />
    </>
  )
}

/** While the game is paused: the tools that act on its handles (Select, Move, Rotate, Scale, snapping), then the paused game's bar. */
function PausedTools() {
  return (
    <>
      <ToolPicker />
      <SnapControl />
      <Divider />
      <PausedToolbar />
    </>
  )
}

export function ViewportToolbar() {
  const status = usePlayStore((s) => s.status)
  const editing = usePauseEdit((s) => s.editing)
  const playing = status !== 'stopped'
  return (
    <div
      role="toolbar"
      aria-label="Viewport"
      data-play={status}
      className={cn(
        '@container relative flex h-8 shrink-0 items-center gap-1 border-b px-1.5 whitespace-nowrap',
        'transition-colors duration-200 ease-out',
        !playing
          ? 'border-line bg-panel'
          : status === 'paused'
            ? 'border-b-[color-mix(in_srgb,var(--color-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-warning)_5%,var(--color-panel))]'
            : 'border-b-accent-line bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-panel))]',
      )}
    >
      {/* While playing, the left takes what it needs (narrow views) and the notes the rest; wide, each takes half beside the centered transport. */}
      <div className={cn('flex min-w-0 items-center gap-1 overflow-hidden', playing ? 'flex-[0_1_auto] @min-[1040px]:flex-1 @min-[1040px]:pr-[84px]' : 'flex-1')}>
        {status === 'paused' && editing ? <PausedTools /> : playing ? <PlaySessionStatus /> : <EditingTools />}
      </div>
      {/* While playing, notes about the game sit in the toolbar, never over its picture: beside the transport (narrow), right of it (wide). */}
      {playing ? (
        <div className="flex min-w-0 flex-1 items-center justify-end overflow-hidden px-1.5 @min-[1040px]:justify-start @min-[1040px]:pl-[84px]">
          <PlayToolbarNotes />
        </div>
      ) : null}
      {/* Narrow: at the right end, so it never moves while the status beside the tools changes; wide: centered. */}
      <div className="flex shrink-0 items-center @min-[1040px]:absolute @min-[1040px]:left-1/2 @min-[1040px]:-translate-x-1/2">
        <PlayControls />
      </div>
      <div className="hidden shrink-0 items-center @min-[440px]:flex @min-[1040px]:hidden">
        <Divider />
      </div>
      <SlidersToolbarButton />
      <HistoryButtons />
    </div>
  )
}
