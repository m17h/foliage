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
 */
import {
  Box,
  Camera,
  ChevronDown,
  Circle,
  Cone,
  Cuboid,
  Cylinder,
  Globe,
  Grid3x3,
  Image,
  Lightbulb,
  Magnet,
  MousePointer2,
  Move,
  Pill,
  Plus,
  Redo2,
  Rotate3d,
  Scale3d,
  ScanSearch,
  Spotlight,
  Square,
  SquareDashed,
  Sun,
  Torus,
  Undo2,
  Brush,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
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
import { cn } from '@/lib/cn'
import { presetLabel, type EntityPreset } from '@shared/scene-ops'
import { editorStore, useEditorStore, type GridUnit, type TransformTool } from '@/store/editor'
import { usePlayStore } from '@/store/play'
import { newPixelArt } from '@/panels/pixel/NewPixelArtDialog'
import { sceneStore, selectCanRedo, selectCanUndo, useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { frameSelection, getCommand, shortcutOf, type CommandId } from './commands'
import { PlayControls, PlaySessionStatus } from './PlayControls'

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

/** Compact ghost toggle with an icon and a label that hides in narrow viewports. */
function ToolbarTextButton({
  icon: Icon,
  label,
  shortLabel,
  ariaLabel,
  tooltip,
  shortcut,
  onClick,
  labelBreakpoint = 'wide',
}: {
  icon?: LucideIcon
  label: string
  shortLabel?: string
  ariaLabel: string
  tooltip: string
  shortcut?: string
  onClick: () => void
  labelBreakpoint?: 'wide' | 'always'
}) {
  return (
    <Tooltip content={tooltip} shortcut={shortcut}>
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        className={cn(
          'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-sm text-fg-muted select-none',
          'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg active:bg-active',
        )}
      >
        {Icon ? <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden /> : null}
        {labelBreakpoint === 'always' ? (
          <>
            <span className="hidden @min-[820px]:inline">{label}</span>
            <span className="@min-[820px]:hidden">{shortLabel ?? label}</span>
          </>
        ) : (
          <span className="hidden @min-[600px]:inline">{label}</span>
        )}
      </button>
    </Tooltip>
  )
}

function SpaceToggle() {
  const space = useEditorStore((s) => s.space)
  const toggleSpace = useEditorStore((s) => s.toggleSpace)
  const world = space === 'world'
  return (
    <ToolbarTextButton
      icon={world ? Globe : Box}
      label={world ? 'World' : 'Local'}
      ariaLabel={`Transform space: ${world ? 'World' : 'Local'}`}
      tooltip={world ? 'World space (click for local)' : 'Local space (click for world)'}
      shortcut={shortcutOf('tool.toggleSpace')}
      onClick={toggleSpace}
    />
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
        label={enabled ? 'Snapping on (hold Ctrl to move freely)' : 'Snapping off (hold Ctrl to snap)'}
        icon={Magnet}
        shortcut={shortcutOf('tool.toggleSnap')}
        pressed={enabled}
        onClick={() => setSnap2d({ snap2dEnabled: !enabled })}
      />
      <Popover>
        <Tooltip content="2D snapping and grid">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="2D snapping and grid"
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
            <div className="flex items-center justify-between">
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
  const snapEnabled = useEditorStore((s) => s.snapEnabled)
  const snapMove = useEditorStore((s) => s.snapMove)
  const snapRotate = useEditorStore((s) => s.snapRotate)
  const snapScale = useEditorStore((s) => s.snapScale)
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled)
  const setSnap = useEditorStore((s) => s.setSnap)

  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        label={snapEnabled ? 'Snapping on' : 'Snapping off'}
        icon={Magnet}
        pressed={snapEnabled}
        onClick={() => setSnapEnabled(!snapEnabled)}
      />
      <Popover>
        <Tooltip content="Snap increments">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Snap increments"
              className={cn(
                'inline-flex h-6 w-3.5 items-center justify-center rounded-r-md text-fg-subtle',
                'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
              )}
            >
              <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent className="w-60" align="start">
          <div className="flex flex-col gap-2 [--field-label-width:64px]">
            <div className="flex items-center justify-between">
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

function GridToggle() {
  const showGrid = useEditorStore((s) => s.showGrid)
  const setShowGrid = useEditorStore((s) => s.setShowGrid)
  return (
    <IconButton
      label={showGrid ? 'Hide grid' : 'Show grid'}
      icon={Grid3x3}
      shortcut={shortcutOf('view.toggleGrid')}
      pressed={showGrid}
      onClick={() => setShowGrid(!showGrid)}
    />
  )
}

type ViewChoice = '2d' | 'perspective' | 'orthographic'

/**
 * One control for how the viewport looks at the scene, replacing the former
 * perspective / orthographic toggle. The button flips between the flat 2D
 * view and the 3D view (a scene opens in its own mode); the chevron picks
 * the 3D projection and, in 2D, zooms to 100%.
 */
function ViewControl() {
  const viewMode = useEditorStore((s) => s.viewMode)
  const projection = useEditorStore((s) => s.projection)
  const flat = viewMode === '2d'
  const choice: ViewChoice = flat ? '2d' : projection
  const label = flat ? '2D' : projection === 'perspective' ? '3D' : '3D Ortho'
  const choose = (value: ViewChoice) => {
    const editor = editorStore.getState()
    if (value === '2d') editor.setViewMode('2d')
    else {
      editor.setProjection(value)
      editor.setViewMode('3d')
    }
  }
  return (
    <div className="hidden shrink-0 items-center @min-[400px]:flex">
      <Tooltip
        content={flat ? 'Flat 2D view (click for 3D)' : '3D view (click for the flat 2D view)'}
        shortcut={shortcutOf('view.toggle2d')}
      >
        <button
          type="button"
          aria-label={`View: ${label}`}
          onClick={() => choose(flat ? projection : '2d')}
          className={cn(
            'inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded-l-md px-1.5 text-sm text-fg-muted select-none',
            'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg active:bg-active',
          )}
        >
          {label}
        </button>
      </Tooltip>
      <DropdownMenu>
        <Tooltip content="View">
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Choose view"
              className={cn(
                'inline-flex h-6 w-3.5 items-center justify-center rounded-r-md text-fg-subtle',
                'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
              )}
            >
              <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="start" className="min-w-48">
          <DropdownMenuRadioGroup value={choice} onValueChange={(value) => choose(value as ViewChoice)}>
            <DropdownMenuRadioItem value="2d">2D</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="perspective">3D Perspective</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="orthographic">3D Orthographic</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {flat ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                shortcut={shortcutOf('view.zoomActualSize')}
                onSelect={() => getViewportHandle()?.zoomToActualSize()}
              >
                Zoom to 100%
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

// --- Add menu ----------------------------------------------------------------

const PRESET_ICONS: Record<EntityPreset, LucideIcon> = {
  empty: SquareDashed,
  box: Box,
  sphere: Circle,
  plane: Square,
  cylinder: Cylinder,
  cone: Cone,
  capsule: Pill,
  torus: Torus,
  model: Cuboid,
  sprite: Image,
  'directional-light': Sun,
  'point-light': Lightbulb,
  'spot-light': Spotlight,
  camera: Camera,
}

const PRESET_GROUPS: { label: string | null; presets: EntityPreset[] }[] = [
  { label: null, presets: ['empty'] },
  { label: 'Meshes', presets: ['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'] },
  { label: '3D models', presets: ['model'] },
  { label: '2D', presets: ['sprite'] },
  { label: 'Lights', presets: ['directional-light', 'point-light', 'spot-light'] },
  { label: 'Camera', presets: ['camera'] },
]

function AddMenu() {
  return (
    <DropdownMenu>
      <Tooltip content="Add an entity to the scene">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" icon={Plus} trailingIcon={ChevronDown} aria-label="Add">
            <span className="hidden @min-[480px]:inline">Add</span>
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-48">
        {PRESET_GROUPS.map((group, index) => (
          <DropdownMenuGroup key={group.label ?? 'root'}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            {group.label ? <DropdownMenuLabel>{group.label}</DropdownMenuLabel> : null}
            {group.presets.map((preset) => (
              <DropdownMenuItem
                key={preset}
                icon={PRESET_ICONS[preset]}
                onSelect={() => sceneStore.getState().createFromPreset(preset)}
              >
                {presetLabel(preset)}
              </DropdownMenuItem>
            ))}
            {group.label === '2D' ? (
              <DropdownMenuItem icon={Brush} onSelect={() => newPixelArt()}>
                New pixel art…
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- Undo / redo ---------------------------------------------------------------

function HistoryButtons() {
  const canUndo = useSceneStore(selectCanUndo)
  const canRedo = useSceneStore(selectCanRedo)
  const undoLabel = useSceneStore((s) => s.past[s.past.length - 1]?.label ?? null)
  const redoLabel = useSceneStore((s) => s.future[s.future.length - 1]?.label ?? null)
  return (
    <div className="hidden shrink-0 items-center gap-0.5 @min-[440px]:flex">
      <IconButton
        label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
        icon={Undo2}
        shortcut={shortcutOf('edit.undo')}
        disabled={!canUndo}
        onClick={() => sceneStore.getState().undo()}
      />
      <IconButton
        label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
        icon={Redo2}
        shortcut={shortcutOf('edit.redo')}
        disabled={!canRedo}
        onClick={() => sceneStore.getState().redo()}
      />
    </div>
  )
}

function EditingTools() {
  return (
    <>
      <AddMenu />
      <Divider />
      <ToolPicker />
      <SpaceToggle />
      <SnapControl />
      <Divider />
      <GridToggle />
      <ViewControl />
      <IconButton
        label={getCommand('view.frameSelection').label}
        icon={ScanSearch}
        shortcut={shortcutOf('view.frameSelection')}
        onClick={frameSelection}
      />
    </>
  )
}

export function ViewportToolbar() {
  const status = usePlayStore((s) => s.status)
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
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">{playing ? <PlaySessionStatus /> : <EditingTools />}</div>
      <div className="flex shrink-0 items-center @min-[1040px]:absolute @min-[1040px]:left-1/2 @min-[1040px]:-translate-x-1/2">
        <PlayControls />
      </div>
      <div className="hidden shrink-0 items-center @min-[440px]:flex @min-[1040px]:hidden">
        <Divider />
      </div>
      <HistoryButtons />
    </div>
  )
}
