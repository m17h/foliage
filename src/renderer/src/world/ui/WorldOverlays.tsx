/**
 * World-building overlays inside the viewport:
 *
 *   - the place brush: a slim rail on the left (what it places, the eraser)
 *     and a small bar on top (size, spacing, More: turn, size range, lean),
 *     the same family as the terrain brushes; [ and ] change the size,
 *     Shift erases, Esc puts it away
 *   - "Editing <object>" with Done, while a reusable object is open on its own
 *   - a hint line that teaches a modifier while it is useful (moving)
 *   - Repeat: line, grid or circle with a live count
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Box, Check, Circle, Cone, Cylinder, Ellipsis, Eraser, Grid3x3, MoveHorizontal, PaintbrushVertical, Plus, Torus, type LucideIcon } from 'lucide-react'
import {
  Button,
  Field,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Switch,
  Tooltip,
  floatingSurface,
  motionRef,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useEditorStore } from '@/store/editor'
import { usePlayStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { isModelPath } from '@shared/scene'
import { isObjectPath, objectNameFromPath } from '@shared/objects/format'
import { KIT_ITEMS, kitDoc } from '@shared/objects/kit'
import { itemsForView } from '@shared/kit2d/catalog'
import { kitPathFor, useSceneKit } from '@/kit2d/actions'
import { useSceneStore } from '@/store/scene'
import type { FileNode } from '@shared/project'
import { ModelThumb } from '@/panels/assets/ModelThumb'
import { useObjectLibrary } from '../library'
import { usePlacing } from '../placing-store'
import { focusStore } from '../focus'
import { finishEditingOriginal, sourceLabel } from '../actions'
import { hintStore } from '../hint'
import { worldViewport } from '../viewport-tools'
import { repeatStore } from '../repeat-store'
import { ObjectThumb } from './ObjectThumb'
import { ArtGuessPill } from './GuessNotes'
import { BarDone, BarMore, BarSlider, BrushBar as KitBar, BrushKeysNote, BrushRail as KitRail, RailDivider } from '@/viewport/brush-kit'
import { useOccupyBottom, useOccupyTopLeft, useZones } from '@/viewport/use-zones'
import { useWorldInFront } from '@/shell/shell-store'
import type { Zones } from '@/viewport/overlay-zones'

/** A row of the bottom zone: centered between what sits in the bottom corners (overlay-zones.ts). */
function BottomSlot({ bottom, zones, children }: { bottom: number; zones: Zones; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom }}>
      {children}
    </div>
  )
}

const SHAPE_ICONS: Record<string, LucideIcon> = { box: Box, sphere: Circle, cylinder: Cylinder, cone: Cone, torus: Torus }
const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'torus']

export function SourceThumb({ source, box }: { source: string; box: number }) {
  if (isObjectPath(source)) return <ObjectThumb path={source} box={box} className="rounded-md bg-raised" />
  if (isModelPath(source)) return <ModelThumb path={source} box={box} className="rounded-md bg-raised" />
  const Icon = SHAPE_ICONS[source] ?? Box
  return (
    <span className="flex items-center justify-center rounded-md bg-raised" style={{ width: box, height: box }}>
      <Icon size={Math.round(box * 0.55)} strokeWidth={1.75} aria-hidden className="text-accent-hover" />
    </span>
  )
}

const Divider = RailDivider

function modelFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') modelFiles(n.children ?? [], out)
    else if (isModelPath(n.path)) out.push(n.path)
  }
  return out
}

/** Everything the brush can place, in groups. */
function SourcePicker({ onPick, chosen }: { onPick: (source: string, add: boolean) => void; chosen: readonly string[] }) {
  const docs = useObjectLibrary((s) => s.docs)
  const files = useProjectStore((s) => s.files)
  const models = modelFiles(files).slice(0, 60)
  const objects = Object.entries(docs).sort((a, b) => a[1].name.localeCompare(b[1].name))
  const kitIds = new Set(Object.values(docs).map((d) => d.id))
  const flat2d = useSceneStore((s) => s.doc?.mode === '2d')
  const kit2d = useSceneKit()
  const kit = flat2d ? [] : KIT_ITEMS.filter((k) => !kitIds.has(kitDoc(k.path)?.id))
  const kitRows2d = flat2d ? itemsForView(kit2d.view).map((d) => ({ path: kitPathFor(d.id, kit2d), name: d.name })) : []
  const row = (source: string, label: string) => (
    <button
      key={source}
      type="button"
      onClick={(e) => onPick(source, e.shiftKey)}
      data-testid={`brush-source-${source}`}
      className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm text-fg hover:bg-hover', chosen.includes(source) && 'bg-active')}
    >
      <SourceThumb source={source} box={22} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {chosen.includes(source) ? <Check size={13} strokeWidth={2} aria-hidden className="text-accent-hover" /> : null}
    </button>
  )
  const heading = (text: string) => <p className="px-1.5 pt-1.5 pb-0.5 text-2xs font-medium tracking-wide text-fg-subtle uppercase">{text}</p>
  return (
    <div className="flex max-h-[420px] flex-col overflow-y-auto p-1">
      {objects.length ? heading('Reusable objects') : null}
      {objects.map(([path, d]) => row(path, d.name || objectNameFromPath(path)))}
      {kit.length ? heading('Starter kit') : null}
      {kit.map((k) => row(k.path, k.name))}
      {kitRows2d.length ? heading('2D kit') : null}
      {kitRows2d.map((k) => row(k.path, k.name))}
      {models.length && !flat2d ? heading('Models') : null}
      {flat2d ? null : models.map((m) => row(m, sourceLabel(m)))}
      {heading('Shapes')}
      {SHAPES.map((s) => row(s, s === 'box' ? 'Cube' : sourceLabel(s)))}
      <p className="px-1.5 pt-1 pb-0.5 text-xs text-fg-subtle">Shift+click to mix several.</p>
    </div>
  )
}

function BrushRail() {
  const sources = usePlacing((s) => s.sources)
  const recent = usePlacing((s) => s.recent)
  const erase = usePlacing((s) => s.erase)
  const set = usePlacing((s) => s.set)
  const close = usePlacing((s) => s.closeBrush)
  const [choosing, setChoosing] = useState(false)
  const pick = (source: string, add: boolean) => {
    // Picked: the list gets out of the way of painting (Shift+click keeps it open to mix several).
    if (!add) setChoosing(false)
    const next = add ? (sources.includes(source) ? sources.filter((x) => x !== source) : [...sources, source]) : [source]
    set({ sources: next.length ? next : [source], erase: false, recent: [...new Set([source, ...recent])].slice(0, 8) })
    void worldViewport()?.readyBrush()
  }
  const shown = [...new Set([...sources, ...recent])].slice(0, 5)
  return (
    <KitRail label="Place brush" testId="place-brush-rail">
      <IconButton label="Place brush: paint objects onto any surface (click to put it away)" icon={PaintbrushVertical} size="md" tooltipSide="right" pressed onClick={close} />
      <Divider />
      {shown.map((source) => (
        <Tooltip key={source} content={`${sourceLabel(source)}${sources.includes(source) ? '' : ' (Shift+click to add it to the mix)'}`} side="right">
          <button
            type="button"
            aria-label={`Place ${sourceLabel(source)}`}
            aria-pressed={sources.includes(source) && !erase}
            data-testid={`brush-rail-${source}`}
            onClick={(e) => pick(source, e.shiftKey)}
            className={cn('rounded-md border transition-shadow', sources.includes(source) && !erase ? 'border-accent shadow-[0_0_0_2px_var(--color-accent-line)]' : 'border-transparent opacity-80 hover:opacity-100')}
          >
            <SourceThumb source={source} box={24} />
          </button>
        </Tooltip>
      ))}
      <Popover open={choosing} onOpenChange={setChoosing}>
        <Tooltip content="Choose what to place: reusable objects, the starter kit, models, Shapes" side="right">
          <PopoverTrigger asChild>
            <button type="button" aria-label="Choose what to place" data-testid="brush-choose" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-active">
              {shown.length ? <Ellipsis size={14} strokeWidth={1.75} aria-hidden /> : <Plus size={14} strokeWidth={1.75} aria-hidden />}
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent side="right" align="start" className="w-60" padded={false}>
          <SourcePicker onPick={pick} chosen={sources} />
        </PopoverContent>
      </Popover>
      <Divider />
      <IconButton label="Eraser: remove what the brush placed (or hold Shift)" shortcut="E" icon={Eraser} tooltipSide="right" pressed={erase} data-testid="brush-erase" onClick={() => set({ erase: !erase })} />
    </KitRail>
  )
}

const toSlider = (r: number) => Math.log(r / 0.5) / Math.log(60 / 0.5)
const fromSlider = (t: number) => Math.round(0.5 * Math.pow(60 / 0.5, t) * 10) / 10

function BrushBar() {
  const s = usePlacing()
  const spacing = <NumberField value={s.spacing} min={0.1} max={50} step={0.25} precision={2} unit="m" onChange={(v) => s.set({ spacing: v })} className="w-16" aria-label="Spacing" />
  return (
    <KitBar title={s.erase ? 'Erase' : 'Place'} testId="place-brush-options">
      {(compact) => (
        <>
          <BarSlider label="Size" hint="Brush size" shortcut="[ ]" value={toSlider(s.radius)} min={0} max={1} step={0.001} onChange={(t) => s.set({ radius: fromSlider(t) })} text={`${s.radius >= 10 ? Math.round(s.radius) : s.radius.toFixed(1)} m`} compact={compact} />
          {compact ? null : (
            <Tooltip content="Distance between the things you paint">
              <label className="flex shrink-0 items-center gap-1.5 text-xs text-fg-muted">
                Spacing
                {spacing}
              </label>
            </Tooltip>
          )}
          <BarMore testId="brush-more">
            {compact ? <Field label="Spacing" hint="Distance between the things you paint">{spacing}</Field> : null}
            <Field label="Turn" hint="Each thing turns a random amount around its up axis (360: any way)">
              <NumberField value={s.turn} min={0} max={360} step={15} precision={0} unit="°" onChange={(v) => s.set({ turn: v })} className="flex-1" aria-label="Random turn" />
            </Field>
            <Field label="Size from" hint="Each thing gets a random size between these">
              <NumberField value={s.sizeMin} min={0.05} max={20} step={0.05} precision={2} onChange={(v) => s.set({ sizeMin: v })} className="flex-1" aria-label="Smallest size" />
              <NumberField value={s.sizeMax} min={0.05} max={20} step={0.05} precision={2} onChange={(v) => s.set({ sizeMax: v })} className="flex-1" aria-label="Largest size" />
            </Field>
            <Field label="Lean" hint="Things tilt to follow the slope they stand on">
              <Switch checked={s.lean} onCheckedChange={(lean) => s.set({ lean })} aria-label="Lean with the ground" />
            </Field>
            <BrushKeysNote strength={false} />
          </BarMore>
          <BarDone onDone={s.closeBrush} testId="brush-done" />
        </>
      )}
    </KitBar>
  )
}

function useBrushKeys(active: boolean) {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      const s = usePlacing.getState()
      if (e.key === 'Escape') {
        e.preventDefault()
        s.closeBrush()
      } else if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        // The brush family's eraser key (the rotate tool does not apply while brushing).
        e.preventDefault()
        e.stopPropagation()
        s.set({ erase: !s.erase })
      } else if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        e.preventDefault()
        const f = e.code === 'BracketLeft' ? 1 / 1.2 : 1.2
        s.set({ radius: Math.min(60, Math.max(0.5, Math.round(s.radius * f * 10) / 10)) })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])
}

function PlaceBrush() {
  const brush = usePlacing((s) => s.brush)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const flat = useEditorStore((s) => s.viewMode === '2d')
  const active = brush && !playing
  void flat
  useBrushKeys(active)
  useEffect(() => {
    if (active) void worldViewport()?.readyBrush()
  }, [active])
  if (!active) return null
  return (
    <>
      <BrushRail />
      <BrushBar />
    </>
  )
}

function EditOriginalBar() {
  const file = focusStore((s) => s.file)
  const name = useObjectLibrary((s) => (file ? (s.docs[file]?.name ?? objectNameFromPath(file)) : null))
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const shown = !!file && !playing
  useOccupyBottom('edit-original', shown ? 320 : null)
  const zones = useZones()
  if (!shown) return null
  return (
    <BottomSlot bottom={zones.stack['edit-original'] ?? 12} zones={zones}>
    <div ref={motionRef} data-motion="rise" data-testid="edit-original-bar" className={cn(floatingSurface, 'pointer-events-auto flex h-9 max-w-full min-w-0 items-center gap-2.5 pr-1 pl-3 backdrop-blur-sm')}>
      <span className="size-1.5 rounded-full bg-info" aria-hidden />
      <span className="text-sm whitespace-nowrap text-fg">
        Editing <span className="font-medium">{name}</span>
      </span>
      <span className="min-w-0 truncate text-xs whitespace-nowrap text-fg-subtle">Copies follow your changes</span>
      <Button size="sm" variant="primary" onClick={() => void finishEditingOriginal()} data-testid="edit-original-done">
        Done
      </Button>
    </div>
    </BottomSlot>
  )
}

function PlacingHint() {
  const text = hintStore((s) => s.text)
  const brush = usePlacing((s) => s.brush)
  // While the game is shown, the paused game's overlay shows the line (play/edit/PausedEdit.tsx).
  const covered = usePlayStore((s) => s.status === 'playing' || s.status === 'paused')
  const shown = !!text && !brush && !covered
  useOccupyBottom('hint', shown ? 360 : null)
  const zones = useZones()
  if (!shown) return null
  return (
    <BottomSlot bottom={(zones.stack.hint ?? 12) + 6} zones={zones}>
      <div ref={motionRef} data-motion="rise" className="pointer-events-none max-w-full truncate rounded-full border border-line-strong bg-overlay/90 px-3 py-1 text-xs whitespace-nowrap text-fg-muted shadow-popover backdrop-blur-sm" data-testid="placing-hint">
        {text}
      </div>
    </BottomSlot>
  )
}

const KINDS = [
  { value: 'line', label: 'Line', icon: MoveHorizontal },
  { value: 'grid', label: 'Grid', icon: Grid3x3 },
  { value: 'circle', label: 'Circle', icon: Circle },
] as const

function RepeatPanel() {
  const r = repeatStore()
  const [, force] = useState(0)
  useEffect(() => {
    if (!r.shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        repeatStore.getState().finish(false)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        repeatStore.getState().finish(true)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [r.shown])
  useOccupyTopLeft('repeat-panel', r.shown, 256, 220)
  if (!r.shown) return null
  return (
    <div ref={motionRef} data-motion="left" data-testid="repeat-panel" className={cn(floatingSurface, 'pointer-events-auto absolute top-2 left-2 z-20 flex w-64 flex-col gap-2 p-2.5 backdrop-blur-sm [--field-label-width:64px]')}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-fg">Repeat {r.name}</span>
        <span className="text-xs text-fg-subtle tabular" data-testid="repeat-count">
          {r.made} {r.made === 1 ? 'copy' : 'copies'}
        </span>
      </div>
      <SegmentedControl aria-label="Repeat as" value={r.kind} options={KINDS.map((k) => ({ value: k.value, label: k.label, icon: k.icon }))} onValueChange={(kind) => r.change({ kind })} fullWidth />
      <Field label="Copies">
        <NumberField value={r.count} min={1} max={200} step={1} precision={0} onChange={(count) => r.change({ count: Math.round(count) })} className="flex-1" aria-label="Copies" />
      </Field>
      <Field label="Spacing" hint="Distance between neighbors (the object's own size when it opened, so they stand edge to edge)">
        <NumberField value={r.spacing} min={0.05} max={500} step={0.25} precision={2} unit="m" onChange={(spacing) => r.change({ spacing })} className="flex-1" aria-label="Spacing" />
      </Field>
      {r.kind !== 'circle' ? (
        <Field label="Direction" hint="Turn the row around the vertical">
          <NumberField value={r.heading} min={-360} max={360} step={15} precision={0} unit="°" onChange={(heading) => { r.change({ heading }); force((n) => n + 1) }} className="flex-1" aria-label="Direction" />
        </Field>
      ) : null}
      <div className="flex justify-end gap-1.5 pt-0.5">
        <Button size="sm" variant="ghost" onClick={() => r.finish(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" onClick={() => r.finish(true)} data-testid="repeat-done">
          Done
        </Button>
      </div>
    </div>
  )
}

export function WorldOverlays() {
  // Another screen in front: nothing of the World floats over it.
  if (!useWorldInFront()) return null
  return (
    <>
      <PlaceBrush />
      <EditOriginalBar />
      <PlacingHint />
      <ArtGuessPill />
      <RepeatPanel />
    </>
  )
}

