/**
 * Right-hand panels of the sprite sheet editor:
 *   Frames      how the image is cut (whole / grid with suggestions / free
 *               rectangles with auto-detect)
 *   Size & look pixels per unit, crisp or smooth, anchor, normal map
 *   Animations  the sheet's animations
 */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Clapperboard,
  Copy,
  Ellipsis,
  Grid3x3,
  Image as ImageIcon,
  Pencil,
  Plus,
  Repeat,
  Rows3,
  Scissors,
  Sparkles,
  Square,
  Trash,
  WandSparkles,
  X,
} from 'lucide-react'
import { isSpriteSheetPath } from '@shared/sprite'
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldRow,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Section,
  SegmentedControl,
  Input,
  Tooltip,
  buttonFieldSurface,
  toast,
} from '@/components/ui'
import type { NumberFieldProps } from '@/components/ui'
import { cn } from '@/lib/cn'
import { CommitInput } from '../../inspector/EntityHeader'
import { AssetThumb } from '../AssetThumb'
import { FrameView } from '../FrameView'
import { ImagePicker } from '../ImagePicker'
import { detectIslands, suggestGrids } from '../sheet-analysis'
import type { GridSuggestion } from '../sheet-analysis'
import { PIVOT_PRESETS, metersLabel, pivotPresetLabel } from '../sheet-geometry'
import {
  addAnimation,
  animationFromRow,
  basename,
  deleteAnimation,
  framesMode,
  gridFromSuggestion,
  listFrames,
  patchAnimation,
  relativeFrom,
  renameAnimation,
  renameListFrame,
  replaceListFrames,
  resolveFrom,
  setGrid,
  switchDiscards,
  switchMode,
  updateListFrame,
} from '../sheet-model'
import type { FramesMode, GridFrames, SheetDraft } from '../sheet-model'
import type { EditorApi } from './editor-api'

/** Muted line under a field, aligned with the controls. */
export function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warning' }) {
  return (
    <div className="flex gap-2">
      <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
      <p className={cn('min-w-0 flex-1 pb-0.5 text-xs', tone === 'warning' ? 'text-warning' : 'text-fg-subtle')}>{children}</p>
    </div>
  )
}

/** NumberField editing the draft: scrubbing is one undo step, typing is one undo step. */
function DraftNumber({
  api,
  undo,
  update,
  ...props
}: Omit<NumberFieldProps, 'onChange' | 'onCommit' | 'onScrubStart' | 'onScrubEnd'> & {
  api: EditorApi
  /** Undo step name. */
  undo: string
  update: (draft: SheetDraft, value: number) => SheetDraft
}) {
  return (
    <NumberField
      size="sm"
      className="min-w-0 flex-1"
      {...props}
      onScrubStart={api.begin}
      onChange={(v) => api.live((d) => update(d, v))}
      onScrubEnd={(v) => {
        api.live((d) => update(d, v))
        api.end(undo)
      }}
      onCommit={(v) => api.edit(undo, (d) => update(d, v))}
    />
  )
}

// --- frames ---------------------------------------------------------------------------------

const MODE_OPTIONS = [
  { value: 'whole' as const, label: 'Whole', icon: Square, tooltip: 'The whole image is one frame' },
  { value: 'grid' as const, label: 'Grid', icon: Grid3x3, tooltip: 'Frames of the same size in rows and columns' },
  { value: 'list' as const, label: 'Free', icon: Scissors, tooltip: 'Draw each frame where it is, any size' },
]

function sameGrid(grid: GridFrames | undefined, s: GridSuggestion): boolean {
  return !!grid && grid.frameWidth === s.frameWidth && grid.frameHeight === s.frameHeight && grid.margin === s.margin && grid.spacing === s.spacing
}

export function FramesPanel({ api }: { api: EditorApi }) {
  const { draft, image, mask } = api
  const mode = framesMode(draft.sheet)
  const [pendingMode, setPendingMode] = useState<FramesMode | null>(null)
  const suggestions = useMemo(() => suggestGrids(image.width, image.height, mask), [image.width, image.height, mask])
  const bestGrid = suggestions[0] ? gridFromSuggestion(suggestions[0]) : undefined

  const apply = (next: FramesMode) => {
    api.setSelection([])
    api.setRecording(false)
    api.edit(next === 'grid' ? 'Cut into a grid' : next === 'list' ? 'Cut freely' : 'Use the whole image', (d) =>
      switchMode(d, next, image.width, image.height, bestGrid),
    )
  }
  const requestMode = (next: FramesMode) => {
    if (next === mode) return
    if (switchDiscards(draft, next) > 0) setPendingMode(next)
    else apply(next)
  }
  const discarding = pendingMode ? switchDiscards(draft, pendingMode) : 0

  return (
    <Section title="Frames" icon={Scissors} storageKey="sprite-editor.frames">
      <SegmentedControl<FramesMode> value={mode} onValueChange={requestMode} options={MODE_OPTIONS} fullWidth aria-label="How the image is cut into frames" />
      {mode === 'whole' ? <p className="pt-1 text-xs text-fg-subtle">The whole image is one frame. Choose Grid or Free to cut it into several.</p> : null}
      {mode === 'grid' ? <GridSettings api={api} suggestions={suggestions} /> : null}
      {mode === 'list' ? <FreeSettings api={api} /> : null}
      <ConfirmDialog
        open={pendingMode !== null}
        onOpenChange={(open) => !open && setPendingMode(null)}
        title={pendingMode === 'grid' ? 'Cut into a grid instead?' : 'Use the whole image instead?'}
        description={`Your ${discarding} hand-placed ${discarding === 1 ? 'frame is' : 'frames are'} kept until you close the editor: switch back to Free to get them back, or undo. Saving in this mode leaves them out of the file.`}
        confirmLabel="Switch"
        onConfirm={() => {
          if (pendingMode) apply(pendingMode)
          setPendingMode(null)
        }}
      />
    </Section>
  )
}

function GridSettings({ api, suggestions }: { api: EditorApi; suggestions: GridSuggestion[] }) {
  const grid = api.draft.sheet.frames?.type === 'grid' ? api.draft.sheet.frames : undefined
  if (!grid) return null
  const total = api.columns * api.rows
  const used = api.frames.length
  const emptyCount = api.empty ? api.empty.filter(Boolean).length : 0
  let lastUsed = (api.empty?.length ?? 0) - 1
  while (lastUsed >= 0 && api.empty?.[lastUsed]) lastUsed--
  const trailing = api.empty ? used - (lastUsed + 1) : 0
  const g = (patch: Partial<Omit<GridFrames, 'type'>>) => (d: SheetDraft) => setGrid(d, patch)

  return (
    <div className="flex flex-col gap-1 pt-1">
      {suggestions.length ? (
        <div className="flex flex-col gap-1 pb-1">
          <span className="text-xs text-fg-subtle">Suggested sizes</span>
          <div className="flex flex-wrap gap-1">
            {suggestions.map((s, i) => {
              const active = sameGrid(grid, s)
              return (
                <Tooltip
                  key={`${s.frameWidth}x${s.frameHeight}`}
                  content={`${s.columns} × ${s.rows} frames of ${s.frameWidth} × ${s.frameHeight} px${s.margin || s.spacing ? `, border ${s.margin}, gap ${s.spacing}` : ''}${s.basis === 'gutters' ? '. Matches the empty space between the drawings.' : '. Fits the image size.'}`}
                >
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => api.edit('Use suggested frame size', (d) => ({ ...d, sheet: { ...d.sheet, frames: gridFromSuggestion(s) } }))}
                    className={cn(
                      'flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs tabular transition-colors duration-100',
                      active ? 'border-accent-line bg-accent-soft text-fg' : 'border-line bg-raised text-fg-muted hover:border-line-strong hover:text-fg',
                    )}
                  >
                    {i === 0 && s.basis === 'gutters' ? <Sparkles size={11} strokeWidth={2} aria-hidden className="text-accent-hover" /> : null}
                    <span className="font-medium">
                      {s.frameWidth}×{s.frameHeight}
                    </span>
                    <span className="text-fg-subtle">
                      {s.columns}×{s.rows}
                    </span>
                  </button>
                </Tooltip>
              )
            })}
          </div>
          {suggestions[0]?.basis === 'gutters' ? (
            <span className="text-2xs text-fg-subtle">
              <Sparkles size={10} strokeWidth={2} aria-hidden className="mr-1 inline text-accent-hover" />
              matches the empty space between the drawings
            </span>
          ) : null}
        </div>
      ) : null}
      <Field label="Frame size" hint="Width and height of one frame in image pixels">
        <FieldRow>
          <DraftNumber api={api} undo="Change frame width" value={grid.frameWidth} min={1} max={api.image.width} step={1} precision={0} label="W" update={(d, v) => g({ frameWidth: v })(d)} aria-label="Frame width" unit=" px" />
          <DraftNumber api={api} undo="Change frame height" value={grid.frameHeight} min={1} max={api.image.height} step={1} precision={0} label="H" update={(d, v) => g({ frameHeight: v })(d)} aria-label="Frame height" unit=" px" />
        </FieldRow>
      </Field>
      <Field label="Border" hint="Empty pixels between the edge of the image and the first frame">
        <DraftNumber api={api} undo="Change border" value={grid.margin} min={0} step={1} precision={0} update={(d, v) => g({ margin: v })(d)} aria-label="Border" unit=" px" />
      </Field>
      <Field label="Gap" hint="Empty pixels between neighbouring frames">
        <DraftNumber api={api} undo="Change gap" value={grid.spacing} min={0} step={1} precision={0} update={(d, v) => g({ spacing: v })(d)} aria-label="Gap between frames" unit=" px" />
      </Field>
      <Field label="Frames" hint="How many cells are used, counting left to right, top to bottom">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Checkbox
            checked={grid.count === undefined}
            label="All cells"
            onCheckedChange={(all) => api.edit(all ? 'Use every cell' : 'Limit frame count', (d) => setGrid(d, { count: all ? undefined : Math.max(1, api.frames.length) }))}
          />
          {grid.count !== undefined ? (
            <DraftNumber api={api} undo="Change frame count" value={grid.count} min={1} max={Math.max(1, total)} step={1} precision={0} update={(d, v) => g({ count: v })(d)} aria-label="Frame count" />
          ) : null}
        </div>
      </Field>
      <Note>
        {api.columns} × {api.rows} cells · {used} {used === 1 ? 'frame' : 'frames'}
        {emptyCount ? ` · ${emptyCount} empty` : ''}
      </Note>
      {trailing > 0 ? (
        <div className="flex gap-2">
          <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
          <Button size="sm" variant="ghost" onClick={() => api.edit('Skip empty cells at the end', (d) => setGrid(d, { count: Math.max(1, lastUsed + 1) }))}>
            Skip the {trailing} empty {trailing === 1 ? 'cell' : 'cells'} at the end
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function FreeSettings({ api }: { api: EditorApi }) {
  const frames = listFrames(api.draft)
  const selected = api.selection.length === 1 ? api.selection[0]! : -1
  const current = frames[selected]
  const [nameError, setNameError] = useState<string | null>(null)

  const detect = () => {
    if (!api.mask) {
      toast.info('This image has no transparent areas, so separate sprites can’t be found.')
      return
    }
    const islands = detectIslands(api.mask)
    if (!islands.length) {
      toast.info('No separate sprites were found.')
      return
    }
    api.setSelection([])
    api.edit('Detect separate sprites', (d) => replaceListFrames(d, islands))
    toast.success(`Found ${islands.length} ${islands.length === 1 ? 'sprite' : 'sprites'}`, {
      description: frames.length ? 'Your earlier frames were replaced. Undo brings them back.' : undefined,
    })
  }

  const setRect = (field: 'x' | 'y' | 'width' | 'height') => (d: SheetDraft, v: number) => {
    const f = listFrames(d)[selected]
    if (!f) return d
    const W = api.image.width
    const H = api.image.height
    const next = { ...f, [field]: Math.round(v) }
    next.x = Math.max(0, Math.min(W - 1, next.x))
    next.y = Math.max(0, Math.min(H - 1, next.y))
    next.width = Math.max(1, Math.min(W - next.x, next.width))
    next.height = Math.max(1, Math.min(H - next.y, next.height))
    return updateListFrame(d, selected, next)
  }

  return (
    <div className="flex flex-col gap-1.5 pt-1">
      <Button size="sm" variant="secondary" icon={WandSparkles} onClick={detect} fullWidth>
        Detect separate sprites
      </Button>
      <p className="text-xs text-fg-subtle">Or drag on the image to draw a frame. Drag a frame to move it, its corners to resize it.</p>
      {frames.length ? (
        <div role="listbox" aria-label="Frames" className="flex max-h-48 flex-col overflow-y-auto rounded-md border border-line bg-raised p-0.5">
          {frames.map((f, i) => (
            <div
              key={i}
              role="option"
              aria-selected={api.selection.includes(i)}
              tabIndex={i === Math.max(0, selected) ? 0 : -1}
              onClick={() => api.setSelection([i])}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  const next = Math.max(0, Math.min(frames.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1)))
                  api.setSelection([next])
                  ;(event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus()
                }
              }}
              className={cn(
                'flex h-7 shrink-0 cursor-default items-center gap-2 rounded-sm px-1.5 text-sm',
                api.selection.includes(i) ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover',
              )}
            >
              <FrameView image={api.image.bitmap} rect={api.frames[i] ?? null} width={20} height={20} pixelArt={api.draft.sheet.filter === 'pixel'} checker />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-xs text-fg-subtle tabular">
                {f.width}×{f.height}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-md border border-dashed border-line-strong px-3 py-3 text-center text-xs text-fg-subtle">No frames yet.</p>
      )}
      {current ? (
        <div className="flex flex-col gap-1 pt-1">
          <Field label="Name" hint="Animations and game code can refer to the frame by this name">
            <CommitInput
              value={current.name}
              aria-label="Frame name"
              className="flex-1"
              onCommit={(name) => {
                const result = renameListFrame(api.draft, selected, name)
                if (typeof result === 'string') {
                  setNameError(result)
                  return
                }
                setNameError(null)
                api.edit('Rename frame', () => result)
              }}
            />
          </Field>
          {nameError ? <Note tone="warning">{nameError}</Note> : null}
          <Field label="Position" hint="Top-left corner in image pixels">
            <FieldRow>
              <DraftNumber api={api} undo="Move frame" value={current.x} min={0} step={1} precision={0} label="X" update={setRect('x')} aria-label="Frame X" />
              <DraftNumber api={api} undo="Move frame" value={current.y} min={0} step={1} precision={0} label="Y" update={setRect('y')} aria-label="Frame Y" />
            </FieldRow>
          </Field>
          <Field label="Size" hint="Width and height in image pixels">
            <FieldRow>
              <DraftNumber api={api} undo="Resize frame" value={current.width} min={1} step={1} precision={0} label="W" update={setRect('width')} aria-label="Frame width" />
              <DraftNumber api={api} undo="Resize frame" value={current.height} min={1} step={1} precision={0} label="H" update={setRect('height')} aria-label="Frame height" />
            </FieldRow>
          </Field>
        </div>
      ) : api.selection.length > 1 ? (
        <p className="text-xs text-fg-subtle">{api.selection.length} frames selected. Press Delete to remove them.</p>
      ) : null}
    </div>
  )
}

// --- size and look ---------------------------------------------------------------------------

export function LookPanel({ api }: { api: EditorApi }) {
  const { sheet } = api.draft
  const ref = api.frames[api.selection[0] ?? 0] ?? api.frames[0]
  const [pickerOpen, setPickerOpen] = useState(false)
  const normalPath = sheet.normalMap ? resolveFrom(api.sheetPath, sheet.normalMap) : null
  const pivotLabel = pivotPresetLabel(sheet.pivot) ?? `Custom (${sheet.pivot[0]}, ${sheet.pivot[1]})`

  return (
    <Section title="Size and look" icon={ImageIcon} storageKey="sprite-editor.look">
      <Field label="Pixels / meter" hint="How many image pixels make one meter in the game world">
        <DraftNumber
          api={api}
          undo="Change size in the world"
          value={sheet.pixelsPerUnit}
          min={0.01}
          step={1}
          scrubStep={0.25}
          precision={2}
          update={(d, v) => (v > 0 && v !== d.sheet.pixelsPerUnit ? { ...d, sheet: { ...d.sheet, pixelsPerUnit: v } } : d)}
          aria-label="Pixels per unit"
        />
      </Field>
      <Note>
        How many image pixels make one meter.
        {ref ? ` A ${ref.width} × ${ref.height} px frame is ${metersLabel(ref.width, sheet.pixelsPerUnit)} wide and ${metersLabel(ref.height, sheet.pixelsPerUnit)} tall.` : ''}
      </Note>
      {ref && ref.height !== sheet.pixelsPerUnit ? (
        <div className="flex gap-2">
          <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
          <Button size="sm" variant="ghost" onClick={() => api.edit('Make a frame 1 m tall', (d) => ({ ...d, sheet: { ...d.sheet, pixelsPerUnit: ref.height } }))}>
            Make a frame 1 m tall
          </Button>
        </div>
      ) : null}
      <Field label="Look" hint="How the image is drawn when it is scaled">
        <SegmentedControl<'pixel' | 'smooth'>
          value={sheet.filter}
          onValueChange={(filter) => api.edit(filter === 'pixel' ? 'Use crisp pixels' : 'Use smooth drawing', (d) => ({ ...d, sheet: { ...d.sheet, filter } }))}
          options={[
            { value: 'pixel', label: 'Crisp pixels' },
            { value: 'smooth', label: 'Smooth' },
          ]}
          fullWidth
          className="flex-1"
          aria-label="Look"
        />
      </Field>
      <Note>{sheet.filter === 'pixel' ? 'Keeps hard pixel edges, for pixel art.' : 'Blends pixels when scaled, for painted or detailed art.'}</Note>
      <Field label="Anchor" hint="The point of each frame that sits on the object’s position" alignTop>
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div role="radiogroup" aria-label="Anchor point" className="grid shrink-0 grid-cols-3 gap-0.5 rounded-md border border-line bg-raised p-0.5">
            {PIVOT_PRESETS.map((preset) => {
              const on = preset.value[0] === sheet.pivot[0] && preset.value[1] === sheet.pivot[1]
              return (
                <Tooltip key={preset.label} content={preset.label}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={preset.label}
                    onClick={() => api.edit('Move anchor', (d) => ({ ...d, sheet: { ...d.sheet, pivot: [...preset.value] as [number, number] } }))}
                    className={cn('flex size-5 items-center justify-center rounded-sm', on ? 'bg-accent' : 'hover:bg-hover')}
                  >
                    <span className={cn('size-1.5 rounded-full', on ? 'bg-accent-fg' : 'bg-fg-faint')} />
                  </button>
                </Tooltip>
              )
            })}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 pt-0.5">
            <span className="text-sm text-fg">{pivotLabel}</span>
            <span className="text-xs text-fg-subtle">Or use the Anchor tool and drag it on the image.</span>
          </div>
        </div>
      </Field>
      <Field label="Normal map" hint="Optional image with the same layout that tells lights how the surface is shaped">
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <button type="button" aria-label={normalPath ? `Normal map: ${basename(normalPath)}` : 'Normal map: none'} className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-2 pl-0.5 text-left text-sm')}>
              {normalPath ? <AssetThumb path={normalPath} box={20} badge={false} /> : <span className="size-5 shrink-0" />}
              <span className={cn('min-w-0 flex-1 truncate', normalPath ? 'text-fg' : 'text-fg-subtle')}>{normalPath ? basename(normalPath) : 'None'}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
            {pickerOpen ? (
              <ImagePicker
                value={normalPath}
                sheets={false}
                allowNone
                aria-label="Normal map image"
                onPick={(path) => {
                  setPickerOpen(false)
                  api.edit(path ? 'Set normal map' : 'Remove normal map', (d) => {
                    const sheet = { ...d.sheet }
                    if (path && !isSpriteSheetPath(path)) sheet.normalMap = relativeFrom(api.sheetPath, path)
                    else delete sheet.normalMap
                    return { ...d, sheet }
                  })
                }}
              />
            ) : null}
          </PopoverContent>
        </Popover>
        {normalPath ? (
          <IconButton
            label="Remove normal map"
            icon={X}
            onClick={() =>
              api.edit('Remove normal map', (d) => {
                const sheet = { ...d.sheet }
                delete sheet.normalMap
                return { ...d, sheet }
              })
            }
          />
        ) : null}
      </Field>
      <Note>Optional. Used by sprites set to “Affected by lights”.</Note>
    </Section>
  )
}

// --- animations ---------------------------------------------------------------------------------

export function AnimationsPanel({ api }: { api: EditorApi }) {
  const animations = Object.entries(api.draft.sheet.animations)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const grid = api.draft.sheet.frames?.type === 'grid'

  const create = () => {
    const frames = [...api.selection].sort((a, b) => a - b)
    const refs = refsFor(api, frames)
    let name = ''
    api.edit(frames.length ? 'New animation from selection' : 'New animation', (d) => {
      const result = addAnimation(d, refs)
      name = result.name
      return result.draft
    })
    api.setActiveAnimation(name)
    api.setRecording(frames.length === 0)
    api.setSelection([])
  }

  const fromRows = () => {
    let first: string | null = null
    let made = 0
    api.edit('Make one animation per row', (d) => {
      let next = d
      for (let row = 0; row < api.rows; row++) {
        const result = animationFromRow(next, api.columns, api.frames.length, row, api.empty ?? undefined)
        if (!result) continue
        next = result.draft
        first ??= result.name
        made++
      }
      return next
    })
    if (first) api.setActiveAnimation(first)
    toast.success(made ? `Made ${made} ${made === 1 ? 'animation' : 'animations'}, one per row` : 'Every row is empty')
  }

  const rename = (from: string, to: string) => {
    const result = renameAnimation(api.draft, from, to)
    if (typeof result === 'string') {
      setError(result)
      return
    }
    setError(null)
    setRenaming(null)
    if (result === api.draft) return
    api.edit('Rename animation', () => result)
    if (api.activeAnimation === from) api.setActiveAnimation(to.trim())
  }

  return (
    <Section
      title="Animations"
      icon={Clapperboard}
      storageKey="sprite-editor.animations"
      actions={animations.length ? <Badge size="sm">{animations.length}</Badge> : null}
    >
      {animations.length ? (
        <div role="listbox" aria-label="Animations" className="flex flex-col gap-px">
          {animations.map(([name, clip]) => {
            const active = name === api.activeAnimation
            return (
              <div
                key={name}
                role="option"
                aria-selected={active}
                tabIndex={0}
                onClick={() => api.setActiveAnimation(active ? null : name)}
                onDoubleClick={() => setRenaming(name)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    api.setActiveAnimation(active ? null : name)
                  } else if (event.key === 'F2') setRenaming(name)
                }}
                className={cn(
                  'group/anim flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm',
                  active ? 'bg-accent-soft text-fg ring-1 ring-accent-line ring-inset' : 'text-fg-muted hover:bg-hover hover:text-fg',
                )}
              >
                {renaming === name ? (
                  <RenameInput value={name} aria-label="Animation name" onCommit={(next) => rename(name, next)} onCancel={() => setRenaming(null)} />
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="shrink-0 text-xs text-fg-subtle tabular">
                      {clip.frames.length} fr · {clip.fps} fps
                    </span>
                    {clip.loop ? <Repeat size={12} strokeWidth={1.75} aria-label="Loops" className="shrink-0 text-fg-subtle" /> : <span className="w-3 shrink-0" />}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton label={`${name} options`} icon={Ellipsis} size="sm" className="opacity-0 group-hover/anim:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" onClick={(e) => e.stopPropagation()} />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem icon={Pencil} onSelect={() => setRenaming(name)}>
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          icon={Copy}
                          onSelect={() => {
                            let copy = ''
                            api.edit('Duplicate animation', (d) => {
                              const result = addAnimation(d, [...clip.frames], `${name}-copy`, clip.fps)
                              copy = result.name
                              return patchAnimation(result.draft, copy, { loop: clip.loop })
                            })
                            api.setActiveAnimation(copy)
                          }}
                        >
                          Duplicate
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          icon={Trash}
                          danger
                          onSelect={() => {
                            api.edit(`Delete animation ${name}`, (d) => deleteAnimation(d, name))
                            if (active) api.setActiveAnimation(null)
                          }}
                        >
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-xs text-fg-subtle">
          No animations yet. {grid ? 'Click the clapperboard next to a row of the image to turn that row into one, or make one below.' : 'Make one below, then click frames on the image to add them.'}
        </p>
      )}
      {error ? <p className="text-xs text-warning">{error}</p> : null}
      <div className="flex flex-wrap gap-1.5 pt-1">
        <Button size="sm" variant="secondary" icon={Plus} onClick={create}>
          {api.selection.length ? `New from ${api.selection.length} selected` : 'New animation'}
        </Button>
        {grid && api.rows > 1 ? (
          <Button size="sm" variant="ghost" icon={Rows3} onClick={fromRows}>
            One per row
          </Button>
        ) : null}
      </div>
    </Section>
  )
}

/** Animation references for frame indices: names for free frames (readable in the file), indices for grids. */
export function refsFor(api: Pick<EditorApi, 'draft'>, indices: readonly number[]): (number | string)[] {
  const list = api.draft.sheet.frames?.type === 'list' ? api.draft.sheet.frames.frames : null
  return indices.map((i) => list?.[i]?.name ?? i)
}

/** Inline rename field: focused with the text selected; Enter or leaving commits, Escape cancels. */
export function RenameInput({ value, onCommit, onCancel, 'aria-label': ariaLabel }: { value: string; onCommit: (value: string) => void; onCancel: () => void; 'aria-label': string }) {
  const [draft, setDraft] = useState(value)
  return (
    <Input
      autoFocus
      value={draft}
      aria-label={ariaLabel}
      className="min-w-0 flex-1"
      data-ui-consume-escape=""
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => (draft.trim() && draft !== value ? onCommit(draft) : onCancel())}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          if (draft.trim() && draft !== value) onCommit(draft)
          else onCancel()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          onCancel()
        }
      }}
    />
  )
}
