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
  Cylinder,
  Globe,
  Grid3x3,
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
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  ICON_STROKE,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { presetLabel, type EntityPreset } from '@shared/scene-ops'
import { useEditorStore, type TransformTool } from '@/store/editor'
import { usePlayStore } from '@/store/play'
import { sceneStore, selectCanRedo, selectCanUndo, useSceneStore } from '@/store/scene'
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

function ProjectionToggle() {
  const projection = useEditorStore((s) => s.projection)
  const setProjection = useEditorStore((s) => s.setProjection)
  const perspective = projection === 'perspective'
  return (
    <div className="hidden @min-[400px]:flex">
      <ToolbarTextButton
        label={perspective ? 'Perspective' : 'Orthographic'}
        shortLabel={perspective ? 'Persp' : 'Ortho'}
        labelBreakpoint="always"
        ariaLabel={`Projection: ${perspective ? 'Perspective' : 'Orthographic'}`}
        tooltip={perspective ? 'Switch to orthographic' : 'Switch to perspective'}
        onClick={() => setProjection(perspective ? 'orthographic' : 'perspective')}
      />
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
  'directional-light': Sun,
  'point-light': Lightbulb,
  'spot-light': Spotlight,
  camera: Camera,
}

const PRESET_GROUPS: { label: string | null; presets: EntityPreset[] }[] = [
  { label: null, presets: ['empty'] },
  { label: 'Meshes', presets: ['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'] },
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
      <ProjectionToggle />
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
