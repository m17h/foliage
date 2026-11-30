/**
 * The compact bar above the canvas: the active tool's settings in plain
 * words, actions for the selection (flip, rotate, clear, ask the AI), the
 * view menu (grids, tiled preview, guides, background, onion skin,
 * reference) and zoom.
 */
import { useState } from 'react'
import {
  Circle,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Maximize,
  RotateCw,
  Square,
  Trash2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { DITHER_PATTERNS, type DitherPattern } from '@shared/pixel/raster'
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Select,
  Tooltip,
} from '@/components/ui'
import { setPixelView } from '@/store/pixel'
import { handOff as draftAgentRequest } from './handoff'
import { usePixelView, useDocUi } from './hooks'
import { askAboutText, requestScope } from './requests'
import { currentTarget } from './hooks'
import { clearSelection, flipSelection, rotateSelection } from './edit-commands'
import { useStudioContext } from './studio-context'
import { useStudio, type Background, type Guides, type ToolSettings } from './studio-store'
import { SIZED_TOOLS, toolDef } from './tool-defs'
import { zoomLabel } from './view'

const PATTERN_NAMES: Record<DitherPattern, string> = {
  checker: 'Checker',
  bayer2: 'Fine grid',
  bayer4: 'Soft grid',
  'lines-h': 'Rows',
  'lines-v': 'Columns',
  diagonal: 'Diagonal',
  sparse: 'Sparse dots',
}

const Divider = () => <span aria-hidden className="h-4 w-px shrink-0 bg-line" />

export function ToolOptions({ path }: { path: string }) {
  const tool = useStudio((s) => s.tool)
  const settings = useStudio((s) => s.settings)
  const patch = useStudio((s) => s.patchSettings)
  const view = usePixelView(path)
  const def = toolDef(tool)
  const set = <K extends keyof ToolSettings>(key: K) => (value: ToolSettings[K]) => patch({ [key]: value } as Partial<ToolSettings>)
  const mirrorX = settings.mirror === 'x' || settings.mirror === 'xy'
  const mirrorY = settings.mirror === 'y' || settings.mirror === 'xy'
  const setMirror = (x: boolean, y: boolean) => patch({ mirror: x && y ? 'xy' : x ? 'x' : y ? 'y' : null })
  const hasSelection = !!view.selection

  return (
    <div className="flex h-9 shrink-0 items-center gap-2 overflow-hidden border-b border-line bg-panel px-2" role="toolbar" aria-label={`${def.label} settings`}>
      <span className="hidden shrink-0 text-xs font-medium text-fg @min-[900px]:inline">{def.label}</span>
      <span className="hidden @min-[900px]:contents"><Divider /></span>
      {SIZED_TOOLS.includes(tool) ? (
        <>
          <Tooltip content="Brush size in pixels" shortcut="[ ]">
            <span className="w-[68px] shrink-0">
              <NumberField value={settings.size} min={1} max={64} step={1} precision={0} unit=" px" aria-label="Brush size" onChange={(v) => set('size')(Math.max(1, Math.min(64, Math.round(v))))} />
            </span>
          </Tooltip>
          {settings.size > 2 ? (
            <SegmentedControl
              aria-label="Brush shape"
              size="sm"
              value={settings.shape}
              onValueChange={set('shape')}
              options={[
                { value: 'square', icon: Square, tooltip: 'Square brush' },
                { value: 'round', icon: Circle, tooltip: 'Round brush' },
              ]}
            />
          ) : null}
          <IconButton label="Mirror left and right (draws on both sides of the middle)" icon={FlipHorizontal2} pressed={mirrorX} onClick={() => setMirror(!mirrorX, mirrorY)} />
          <IconButton label="Mirror top and bottom" icon={FlipVertical2} pressed={mirrorY} onClick={() => setMirror(mirrorX, !mirrorY)} />
        </>
      ) : null}
      {tool === 'pencil' || tool === 'line' ? (
        <Tooltip content="Removes doubled corners as you draw, so lines stay one pixel thin">
          <span className="shrink-0">
            <Checkbox checked={settings.perfect} onCheckedChange={set('perfect')} label="Clean lines" />
          </span>
        </Tooltip>
      ) : null}
      {tool === 'rect' || tool === 'ellipse' ? <Checkbox checked={settings.fillShapes} onCheckedChange={set('fillShapes')} label="Filled" /> : null}
      {tool === 'shade' ? (
        <SegmentedControl
          aria-label="Shade direction"
          size="sm"
          value={settings.shade}
          onValueChange={set('shade')}
          options={[
            { value: 'darker', label: 'Darker' },
            { value: 'lighter', label: 'Lighter' },
          ]}
        />
      ) : null}
      {tool === 'dither' ? (
        <Select<DitherPattern>
          aria-label="Dither pattern"
          value={settings.pattern}
          onValueChange={set('pattern')}
          className="w-28"
          options={DITHER_PATTERNS.map((p) => ({ value: p, label: PATTERN_NAMES[p] }))}
        />
      ) : null}
      {tool === 'fill' || tool === 'wand' ? (
        <>
          <Tooltip content="Only the area connected to where you click (off: every pixel of that color)">
            <span className="shrink-0">
              <Checkbox checked={settings.contiguous} onCheckedChange={set('contiguous')} label="Connected only" />
            </span>
          </Tooltip>
          <Tooltip content="Judge areas by the whole picture, not only this layer">
            <span className="shrink-0">
              <Checkbox checked={settings.sampleAll} onCheckedChange={set('sampleAll')} label="All layers" />
            </span>
          </Tooltip>
        </>
      ) : null}
      {['pencil', 'fill', 'dither', 'line', 'rect', 'ellipse'].includes(tool) ? (
        <Tooltip content="Paint only over pixels that are already drawn (keeps the outline of the shape)">
          <span className="shrink-0">
            <Checkbox checked={settings.lockAlpha} onCheckedChange={set('lockAlpha')} label={<span className="whitespace-nowrap">Only drawn<span className="hidden @min-[860px]:inline"> pixels</span></span>} />
          </span>
        </Tooltip>
      ) : null}
      {hasSelection ? <SelectionActions path={path} /> : <p className="hidden min-w-0 flex-1 truncate text-xs text-fg-subtle @min-[1100px]:block">{def.hint}</p>}
      <span className="flex-1" />
      <ViewMenu />
      <Divider />
      <ZoomControls path={path} />
    </div>
  )
}

function SelectionActions({ path }: { path: string }) {
  const [angle, setAngle] = useState(15)
  const tool = useStudio((s) => s.tool)
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Divider />
      <span className="shrink-0 pl-1 text-xs text-fg-subtle">Selection</span>
      <IconButton label="Flip left to right" shortcut="Shift+H" icon={FlipHorizontal2} onClick={() => flipSelection(path, 'x')} />
      <IconButton label="Flip upside down" shortcut="Shift+V" icon={FlipVertical2} onClick={() => flipSelection(path, 'y')} />
      <Popover>
        <Tooltip content="Rotate (clean pixel rotation)" shortcut="Shift+R">
          <PopoverTrigger asChild>
            <button type="button" aria-label="Rotate" className="flex size-6 items-center justify-center rounded-sm text-fg-muted hover:bg-hover hover:text-fg">
              <RotateCw size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent padded align="start" className="w-60">
          <p className="mb-2 text-xs text-fg-muted">Quarter turns keep every pixel. Other angles redraw the pixels cleanly (RotSprite), without blur.</p>
          <div className="mb-2 flex gap-1">
            <Button size="sm" onClick={() => rotateSelection(path, 90)}>90° right</Button>
            <Button size="sm" onClick={() => rotateSelection(path, -90)}>90° left</Button>
            <Button size="sm" onClick={() => rotateSelection(path, 180)}>180°</Button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-20">
              <NumberField value={angle} min={-180} max={180} step={5} precision={0} unit="°" aria-label="Angle" onChange={setAngle} />
            </span>
            <Button size="sm" variant="primary" onClick={() => rotateSelection(path, angle)}>
              Rotate
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <IconButton label="Clear the selected pixels" shortcut="Delete" icon={Trash2} onClick={() => clearSelection(path)} />
      <IconButton label="Deselect" shortcut="Mod+D" icon={X} onClick={() => setPixelView(path, { selection: null })} />
      <Tooltip content="Ask the AI about the selected area (fills the chat, you send it)">
        <Button
          size="sm"
          variant="accent"
          icon={WandSparkles}
          onClick={() => {
            const target = currentTarget(path)
            if (target) draftAgentRequest(askAboutText(target), requestScope(target))
          }}
        >
          Ask AI
        </Button>
      </Tooltip>
      {tool !== 'move' && tool !== 'select' && tool !== 'lasso' ? null : <span className="hidden truncate pl-1 text-xs text-fg-subtle @min-[1200px]:inline">Drag inside to move · Alt+drag copies</span>}
    </div>
  )
}

const BACKGROUNDS: { value: Background; label: string }[] = [
  { value: 'checker', label: 'Checkerboard' },
  { value: 'dark', label: 'Dark' },
  { value: 'mid', label: 'Gray' },
  { value: 'light', label: 'Light' },
]

const GUIDES: { value: Guides; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'iso', label: 'Isometric (2:1 lines)' },
  { value: 'topdown', label: 'Top-down (16 px tiles)' },
]

function ViewMenu() {
  const view = useStudio((s) => s.view)
  const patchView = useStudio((s) => s.patchView)
  return (
    <DropdownMenu>
      <Tooltip content="Grids, tiled preview, guides and background">
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" icon={Eye} aria-label="View options">
            <span className="hidden @min-[860px]:inline">View</span>
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuCheckboxItem checked={view.grid} shortcut="Mod+'" onCheckedChange={(grid) => patchView({ grid })}>
          Pixel grid (when zoomed in)
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={view.tiled} onCheckedChange={(tiled) => patchView({ tiled })}>
          Repeat as a tile (check seams)
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={view.onion} shortcut="O" onCheckedChange={(onion) => patchView({ onion })}>
          Onion skin (see nearby frames)
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Tile grid</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(view.tileGrid)} onValueChange={(v) => patchView({ tileGrid: Number(v) })}>
          {[0, 8, 16, 32].map((n) => (
            <DropdownMenuRadioItem key={n} value={String(n)}>
              {n ? `Every ${n} pixels` : 'Off'}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Drawing guides</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={view.guides} onValueChange={(v) => patchView({ guides: v as Guides })}>
          {GUIDES.map((g) => (
            <DropdownMenuRadioItem key={g.value} value={g.value}>
              {g.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Background</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={view.background} onValueChange={(v) => patchView({ background: v as Background })}>
          {BACKGROUNDS.map((b) => (
            <DropdownMenuRadioItem key={b.value} value={b.value}>
              {b.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ZoomControls({ path }: { path: string }) {
  const { canvas } = useStudioContext()
  const zoom = useDocUi(path).viewport?.zoom ?? 1
  return (
    <div className="flex shrink-0 items-center">
      <span className="hidden @min-[880px]:contents">
        <IconButton label="Zoom out" shortcut="-" icon={ZoomOut} onClick={() => canvas.current?.zoomBy(-1)} />
      </span>
      <Tooltip content="Actual size (1 pixel = 1 screen pixel)" shortcut="1">
        <button type="button" onClick={() => canvas.current?.actualSize()} className="h-6 w-12 rounded-sm text-center text-xs text-fg-muted tabular hover:bg-hover hover:text-fg">
          {zoomLabel(zoom)}
        </button>
      </Tooltip>
      <span className="hidden @min-[880px]:contents">
        <IconButton label="Zoom in" shortcut="+" icon={ZoomIn} onClick={() => canvas.current?.zoomBy(1)} />
      </span>
      <IconButton label="Fit to window" shortcut="0" icon={Maximize} onClick={() => canvas.current?.fit()} />
    </div>
  )
}
