/**
 * The character screen's Gear view ("try on"): the character wearing what is
 * picked, playing an animation in every facing at once, so anything that
 * doesn't line up shows at a glance. Left: the slots (the project's
 * inventory slots) and what each wears; middle: the facings and the slot's
 * items to click on; right: where the slot sits on this character and how
 * the item fits (nudge per facing), its look and colors.
 *
 * Where slots sit and items' fits are the character's (`gear` in its
 * .rig.json: undo steps of the character); looks and colors are the item's
 * row (game data: undo steps there). Design: docs/design/2026-12-10-gear.md.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Database, Pause, Play, RotateCcw, Shirt, Sparkles, TriangleAlert, ZoomIn, ZoomOut } from 'lucide-react'
import {
  Badge,
  Button,
  Checkbox,
  ColorPicker,
  EmptyState,
  Field,
  FieldRow,
  ICON_STROKE,
  IconButton,
  More,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Section,
  SegmentedControl,
  Select,
  Switch,
  Tooltip,
} from '@/components/ui'
import { buttonFieldSurface } from '@/components/ui/styles'
import { cn } from '@/lib/cn'
import { tagForAi } from '@/tags/draft'
import { shellStore } from '@/shell/shell-store'
import { rigsStore } from '@/store/rig'
import { changeInventory, changeTable, inventoryEntries, tablesById, useGameData } from '@/game-data/store'
import { ValueControl } from '@/game-data/ValueControl'
import { Thumb } from '@/game-data/Pickers'
import type { DataField, InventoryKind } from '@shared/game-data/format'
import type { GearMount } from '@shared/gear/format'
import { lookColors, lookKey, type ColorSwap, type GearLook } from '@shared/gear/look'
import { gearSlotOf, isGearPart, mountFor, wearGear, type WornItem } from '@shared/gear/wear'
import { rigOrigin, type RigDoc, type RigSource, type RigView } from '@shared/rig/format'
import { rigViews, viewSource } from '@shared/rig/views'
import { animationList, FrameSource, playedAnimation } from '../model/frames'
import { useSession, type Session } from '../session'
import { fitValues, gearFacts, gearItem, gearSlots, lookPath, slotItems, withFit, withMount, withViewPlace, type GearItem, type GearSlot } from './model'
import { useGear, useLooks, emptyTryOn, type TryOn } from './state'

const FACING_WORDS: Record<RigView, string> = {
  right: 'Right',
  'down-right': 'Down right',
  down: 'Down',
  'down-left': 'Down left',
  left: 'Left',
  'up-left': 'Up left',
  up: 'Up',
  'up-right': 'Up right',
}
const facingWord = (v: RigView | null) => (v ? FACING_WORDS[v] : 'Side')
const FACING_ORDER: RigView[] = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left']

/** Columns and zoom that show 
 frames biggest in a box (whole-number zoom, at most 12). */
function facingLayout(n: number, fw: number, fh: number, width: number, height: number): { columns: number; zoom: number } {
  const gap = 24
  const label = 22
  let best = { columns: n, zoom: 1 }
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns)
    const zoom = Math.floor(Math.min((width - gap * (columns + 1)) / (columns * fw), (height - gap * (rows + 1) - rows * label) / (rows * fh)))
    if (zoom > best.zoom) best = { columns, zoom }
  }
  return { columns: best.columns, zoom: Math.max(1, Math.min(12, best.zoom)) }
}

/** Fields a table gets when an item's look or colors are first set here. */
const WORN_FIELD: DataField = { key: 'worn', label: 'Worn look', type: 'asset', kind: 'image', description: 'How it looks on a character: a picture, or a sprite sheet with a drawing per facing. Empty: its picture.' }
const COLORS_FIELD: DataField = { key: 'wornColors', label: 'Worn colors', type: 'list', fields: [{ key: 'from', label: 'From', type: 'color' }, { key: 'to', label: 'To', type: 'color' }] }

function setRowValue(item: GearItem, field: DataField, value: unknown, label: string): void {
  changeTable(item.table, label, (t) => ({
    ...t,
    fields: t.fields.some((f) => f.key === field.key) ? t.fields : [...t.fields, field],
    rows: t.rows.map((r) => (r.id === item.id ? { ...r, [field.key]: value } : r)),
  }))
}

export function GearView() {
  const s = useSession()
  const t = useGear((st) => st.byPath[s.path]) ?? emptyTryOn()
  const patch = (p: Partial<TryOn> | ((t: TryOn) => Partial<TryOn>)) => useGear.getState().patch(s.path, p)
  const files = useGameData((st) => st.files)
  const tables = useMemo(() => tablesById(files), [files])
  const inventories = useMemo(() => inventoryEntries(files).map((e) => ({ id: e.id, doc: e.doc as InventoryKind | null })), [files])
  const slots = useMemo(() => gearSlots(inventories, s.doc), [inventories, s.doc])
  const slot = slots.find((x) => x.id === t.slot) ?? slots.find((x) => x.hint) ?? slots[0] ?? null
  const items = useMemo(() => (slot ? slotItems(slot, tables) : []), [slot, tables])

  // What is tried on, with looks.
  const worn = useMemo(() => Object.entries(t.worn).map(([slotId, ref]) => ({ slot: slots.find((x) => x.id === slotId), item: gearItem(tables, ref) })).filter((w): w is { slot: GearSlot; item: GearItem } => !!w.slot && !!w.item), [t.worn, slots, tables])
  const wanted = useMemo(() => worn.filter((w) => lookPath(w.item)).map((w) => ({ path: lookPath(w.item), colors: w.item.colors })), [worn])
  const { looks, errors } = useLooks(wanted)
  const wornItems = useMemo<WornItem[]>(
    () => worn.map((w) => ({ slot: w.slot.id, item: w.item.ref, look: lookPath(w.item) ? (looks.get(lookKey(lookPath(w.item), w.item.colors)) ?? null) : null, hint: w.slot.hint || w.slot.id })),
    [worn, looks],
  )
  const dressed = useMemo(() => wearGear(s.doc, wornItems, s.lookup), [s.doc, wornItems, s.lookup])
  const frames = useMemo(() => {
    const lookup = (source: RigSource) => (typeof source === 'string' ? dressed.images.get(source) : undefined) ?? s.lookup(source)
    return new FrameSource(dressed.rig, s.animations, lookup)
  }, [dressed, s.animations, s.lookup])
  const overrides = useMemo(() => (dressed.hidden.length ? { hidden: dressed.hidden } : undefined), [dressed.hidden])

  const names = animationList(s.animations)
  const animation = t.animation && names.includes(t.animation) ? t.animation : (['walk', 'run', 'idle'].find((n) => names.includes(n)) ?? names[0] ?? null)
  // Compass order from the front: down, down right, right, up right, up, up left, left, down left.
  const views: (RigView | null)[] = rigViews(s.doc).length ? FACING_ORDER.filter((v) => rigViews(s.doc).includes(v)) : [null]
  const focusView = t.view && views.includes(t.view) ? t.view : views[0]!

  if (!slots.length) return <NoSlots />

  return (
    <div className="flex min-h-0 flex-1" data-testid="gear-view">
      <SlotList slots={slots} selected={slot?.id ?? null} worn={t.worn} tables={tables} doc={s.doc} onSelect={(id) => patch({ slot: id })} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Toolbar names={names} animation={animation} t={t} patch={patch} />
        <Facings s={s} frames={frames} dressedRig={dressed.rig} overrides={overrides} views={views} focusView={focusView} animation={animation} t={t} patch={patch} slot={slot} worn={worn} />
        {slot ? <ItemStrip slot={slot} items={items} wornRef={t.worn[slot.id] ?? null} onPick={(ref) => patch((x) => { const next = { ...x.worn }; if (ref) next[slot.id] = ref; else delete next[slot.id]; return { worn: next } })} /> : null}
      </div>
      <aside aria-label="Gear settings" className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel [--field-label-width:76px]">
        <div className="min-h-0 flex-1 overflow-y-auto">
          {slot ? (
            <>
              <SlotSection s={s} slot={slot} report={dressed.report[slot.id]} />
              {t.worn[slot.id] ? <ItemSection s={s} slot={slot} item={gearItem(tables, t.worn[slot.id]!)} t={t} patch={patch} view={focusView} report={dressed.report[slot.id]} look={(() => { const it = gearItem(tables, t.worn[slot.id]!); return it && lookPath(it) ? (looks.get(lookKey(lookPath(it), it.colors)) ?? null) : null })()} error={(() => { const it = gearItem(tables, t.worn[slot.id]!); return it && lookPath(it) ? (errors.get(lookKey(lookPath(it), it.colors)) ?? null) : null })()} views={views} /> : (
                <p className="px-3 py-3 text-xs text-fg-subtle">Pick something below the character to try it on in {slot.name}.</p>
              )}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  )
}

function NoSlots() {
  return (
    <div className="flex flex-1 items-center justify-center p-8" data-testid="gear-view">
      <EmptyState
        icon={Shirt}
        title="No slots to wear things in yet"
        description="Gear goes in the slots of an inventory (a helmet in Head, a sword in Main hand). Make an Equipment inventory in Data, then try things on here."
        action={
          <Button variant="primary" size="sm" icon={Database} onClick={() => shellStore.getState().setScreen('data')}>
            Open Data
          </Button>
        }
      />
    </div>
  )
}

// --- the slots --------------------------------------------------------------------------------------

function SlotList({ slots, selected, worn, tables, doc, onSelect }: { slots: GearSlot[]; selected: string | null; worn: Record<string, string>; tables: ReturnType<typeof tablesById>; doc: RigDoc; onSelect: (id: string) => void }) {
  const shown = slots.filter((x) => x.hint)
  const hidden = slots.filter((x) => !x.hint)
  const row = (x: GearSlot) => {
    const item = worn[x.id] ? gearItem(tables, worn[x.id]!) : null
    const place = x.hint ? mountFor(doc, x.id, x.hint) : null
    return (
      <button
        key={x.id}
        type="button"
        aria-pressed={selected === x.id}
        aria-label={`${x.name}: ${item ? item.name : 'nothing'}`}
        onClick={() => onSelect(x.id)}
        className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left', selected === x.id ? 'bg-selected text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
      >
        <Thumb picture={item ? item.picture || item.worn : ''} label={item?.name ?? x.name} size={24} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{x.name}</span>
          <span className="truncate text-xs text-fg-subtle">{item ? item.name : 'Nothing'}</span>
        </span>
        {x.hint && !place ? (
          <Tooltip content="No place for it on this character yet: choose one on the right">
            <TriangleAlert size={13} strokeWidth={2} aria-label="No place on this character" className="shrink-0 text-warning" />
          </Tooltip>
        ) : x.hint && place?.guessed ? (
          <Badge size="sm" variant="neutral">guessed</Badge>
        ) : null}
      </button>
    )
  }
  return (
    <nav aria-label="Slots" className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-panel p-2">
      <p className="px-2 pt-1 pb-1.5 text-xs font-semibold text-fg-subtle">Slots</p>
      {shown.map(row)}
      {hidden.length ? (
        <>
          <p className="px-2 pt-3 pb-1 text-xs text-fg-subtle">Not shown on characters</p>
          {hidden.map(row)}
        </>
      ) : null}
    </nav>
  )
}

// --- toolbar and facings ----------------------------------------------------------------------------

function Toolbar({ names, animation, t, patch }: { names: string[]; animation: string | null; t: TryOn; patch: (p: Partial<TryOn>) => void }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
      <Select value={animation ?? ''} onValueChange={(v) => patch({ animation: v })} options={names.map((n) => ({ value: n, label: n }))} aria-label="Animation" className="w-36" placeholder="No animations" />
      <IconButton label={t.playing ? 'Pause' : 'Play'} icon={t.playing ? Pause : Play} shortcut="Space" onClick={() => patch({ playing: !t.playing })} />
      <span className="flex-1" />
      <span className="hidden text-xs text-fg-subtle @min-[900px]/char:inline">Click an item on the character to pick it · arrows nudge it by a pixel</span>
    </div>
  )
}

interface FacingsProps {
  s: Session
  frames: FrameSource
  dressedRig: RigDoc
  overrides: { hidden: string[] } | undefined
  views: (RigView | null)[]
  focusView: RigView | null
  animation: string | null
  t: TryOn
  patch: (p: Partial<TryOn> | ((t: TryOn) => Partial<TryOn>)) => void
  slot: GearSlot | null
  worn: { slot: GearSlot; item: GearItem }[]
}

function Facings({ s, frames, dressedRig, overrides, views, focusView, animation, t, patch, slot, worn }: FacingsProps) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<[number, number]>([800, 400])
  const [time, setTime] = useState(0)
  useEffect(() => {
    const el = host.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]))
    ro.observe(el)
    setSize([el.clientWidth, el.clientHeight])
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!t.playing) return
    let raf = 0
    const start = performance.now() - time * 1000
    const loop = () => {
      setTime((performance.now() - start) / 1000)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.playing])

  const [fw, fh] = s.doc.size
  const layout = facingLayout(views.length, fw, fh, size[0], size[1])
  const zoom = t.zoom ?? layout.zoom
  const selectedParts = useMemo(() => new Set(dressedRig.parts.map((p, i) => [p.name, i] as const).filter(([n]) => slot && gearSlotOf(n) === slot.id).map(([, i]) => i + 1)), [dressedRig, slot])

  // Nudging with the keyboard: the item in the picked slot, in every facing (or the focused one).
  const item = slot ? worn.find((w) => w.slot.id === slot.id)?.item ?? null : null
  const nudge = (dx: number, dy: number, view: RigView | null) => {
    if (!slot || !item) return
    const base = mountFor(s.doc, slot.id, slot.hint || slot.id)?.mount ?? { on: [] }
    // A mirrored facing (left) is drawn from its source flipped: moves there go the other way in the source.
    const mirrored = !!view && viewSource(s.doc, view).mirrored
    const target = t.perFacing ? view : null
    const drawn = target && mirrored ? viewSource(s.doc, target).source : target
    const sx = mirrored ? -dx : dx
    const now = fitValues(s.doc.gear, slot.id, item.ref, drawn)
    rigsStore.getState().commit(s.path, `Nudge ${item.name}`, (d) => withFit(d, slot.id, base, item.ref, drawn, { x: now.x + sx, y: now.y + dy }), { merge: `gear-nudge:${slot.id}:${item.ref}` })
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 4 : 1
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (d[e.key] && item) {
      e.preventDefault()
      e.stopPropagation()
      nudge(d[e.key]![0], d[e.key]![1], focusView)
    } else if (e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      patch({ playing: !t.playing })
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div ref={host} tabIndex={0} onKeyDown={onKeyDown} aria-label="The character in every facing" style={{ gridTemplateColumns: `repeat(${layout.columns}, auto)` }} className="relative grid min-h-0 flex-1 place-content-center gap-6 overflow-auto bg-canvas p-6 outline-none focus-visible:ring-1 focus-visible:ring-accent-line" data-testid="gear-facings">
      {views.map((view) => {
        const anim = playedAnimation(dressedRig, frames.animations, animation, view)
        let tick = 0
        if (anim && animation) {
          const ticks = frames.ticksOf(anim, view, animation)
          tick = Math.floor(time * anim.fps) % Math.max(1, ticks.poses.length)
        }
        const frame = frames.frame(view, anim, animation ?? '', tick, overrides ? { overrides } : {})
        return (
          <figure key={view ?? 'side'} className="flex flex-col items-center gap-1.5">
            <FacingCanvas
              image={frame.color}
              owner={frame.owner}
              zoom={zoom}
              selected={selectedParts}
              focused={views.length > 1 && view === focusView}
              originY={rigOrigin(s.doc)[1]}
              label={facingWord(view)}
              onPick={(index) => {
                const part = index > 0 ? dressedRig.parts[index - 1] : undefined
                const slotId = part && isGearPart(part.name) ? gearSlotOf(part.name) : null
                patch(slotId ? { slot: slotId, view } : { view })
              }}
              onDrag={(dx, dy) => nudge(dx, dy, view)}
            />
            <figcaption className={cn('text-xs', view === focusView && views.length > 1 ? 'font-medium text-fg' : 'text-fg-subtle')}>{facingWord(view)}</figcaption>
          </figure>
        )
      })}
    </div>
      <div className="absolute bottom-2 left-2 flex items-center gap-0.5 rounded-md border border-line bg-overlay/90 px-1 py-0.5">
        <IconButton label="Smaller" icon={ZoomOut} onClick={() => patch({ zoom: Math.max(1, zoom - 1) })} />
        <span className="w-8 text-center text-xs text-fg-muted tabular">{zoom}×</span>
        <IconButton label="Bigger" icon={ZoomIn} onClick={() => patch({ zoom: Math.min(16, zoom + 1) })} />
        {t.zoom !== null ? (
          <Button size="sm" variant="ghost" onClick={() => patch({ zoom: null })}>
            Fit
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function FacingCanvas({ image, owner, zoom, selected, focused, originY, label, onPick, onDrag }: { image: { width: number; height: number; data: Uint8ClampedArray }; owner: Int16Array; zoom: number; selected: Set<number>; focused: boolean; originY: number; label: string; onPick: (ownerIndex: number) => void; onDrag: (dx: number, dy: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const w = image.width
  const h = image.height
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    c.width = w * zoom
    c.height = h * zoom
    ctx.imageSmoothingEnabled = false
    // A quiet checker, the ground line, the character, then the picked slot outlined.
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      ctx.fillStyle = ((x + y) / 2) % 2 ? '#2a2d36' : '#252830'
      ctx.fillRect(x * zoom, y * zoom, 2 * zoom, 2 * zoom)
    }
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.fillRect(0, Math.round(originY) * zoom, w * zoom, Math.max(1, Math.floor(zoom / 3)))
    const off = document.createElement('canvas')
    off.width = w
    off.height = h
    off.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), w, h), 0, 0)
    ctx.drawImage(off, 0, 0, w * zoom, h * zoom)
    if (selected.size) {
      ctx.fillStyle = '#7aa2ff'
      const lw = Math.max(1, Math.floor(zoom / 4))
      const is = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && selected.has(owner[y * w + x]!)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!is(x, y)) continue
        if (!is(x - 1, y)) ctx.fillRect(x * zoom, y * zoom, lw, zoom)
        if (!is(x + 1, y)) ctx.fillRect((x + 1) * zoom - lw, y * zoom, lw, zoom)
        if (!is(x, y - 1)) ctx.fillRect(x * zoom, y * zoom, zoom, lw)
        if (!is(x, y + 1)) ctx.fillRect(x * zoom, (y + 1) * zoom - lw, zoom, lw)
      }
    }
  }, [image, owner, zoom, selected, w, h, originY])
  const at = (e: ReactPointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return [Math.floor(((e.clientX - r.left) / r.width) * w), Math.floor(((e.clientY - r.top) / r.height) * h)] as const
  }
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`${label} facing`}
      className={cn('cursor-pointer rounded-sm', focused ? 'ring-1 ring-accent-line' : '')}
      style={{ width: w * zoom, height: h * zoom, imageRendering: 'pixelated' }}
      onPointerDown={(e) => {
        const [x, y] = at(e)
        onPick(x >= 0 && y >= 0 && x < w && y < h ? owner[y * w + x]! : 0)
        if (x >= 0 && y >= 0 && x < w && y < h && selected.has(owner[y * w + x]!)) {
          drag.current = { x, y, moved: false }
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const [x, y] = at(e)
        if (x !== d.x || y !== d.y) {
          onDrag(x - d.x, y - d.y)
          drag.current = { x, y, moved: true }
        }
      }}
      onPointerUp={() => {
        drag.current = null
      }}
    />
  )
}

function ItemStrip({ slot, items, wornRef, onPick }: { slot: GearSlot; items: GearItem[]; wornRef: string | null; onPick: (ref: string | null) => void }) {
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-line bg-panel px-3 py-2" aria-label={`Things for ${slot.name}`}>
      <p className="text-xs text-fg-subtle">
        Try on in <span className="font-medium text-fg">{slot.name}</span>
        {items.length ? '' : ': nothing in the game data fits this slot yet'}
      </p>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <Tile label="Nothing" picture="" on={!wornRef} onClick={() => onPick(null)} />
        {items.map((it) => (
          <Tile key={it.ref} label={it.name} picture={it.picture || it.worn} on={wornRef === it.ref} onClick={() => onPick(it.ref)} />
        ))}
      </div>
    </div>
  )
}

function Tile({ label, picture, on, onClick }: { label: string; picture: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} title={label} className={cn('flex w-[72px] shrink-0 flex-col items-center gap-1 rounded-md border p-1.5 text-center', on ? 'border-accent-line bg-accent-soft text-fg' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg')}>
      <Thumb picture={picture} label={label === 'Nothing' ? '–' : label} size={36} />
      <span className="w-full truncate text-xs">{label}</span>
    </button>
  )
}

// --- settings ----------------------------------------------------------------------------------------

const OWN_PART = '\u0000own'

function PartsPicker({ value, parts, onChange, label, empty }: { value: string[]; parts: string[]; onChange: (next: string[]) => void; label: string; empty: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${value.join(', ') || empty}`} className={cn(buttonFieldSurface, 'flex h-6 w-full min-w-0 items-center px-2 text-left text-sm')}>
          <span className={cn('truncate', value.length ? 'text-fg' : 'text-fg-subtle')}>{value.join(', ') || empty}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="max-h-80 w-56 overflow-y-auto">
        <div className="flex flex-col gap-1.5">
          {parts.map((p) => (
            <Checkbox key={p} checked={value.includes(p)} label={p} onCheckedChange={(on) => onChange(on ? [...value, p] : value.filter((x) => x !== p))} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SlotSection({ s, slot, report }: { s: Session; slot: GearSlot; report: ReturnType<typeof wearGear>['report'][string] | undefined }) {
  const found = slot.hint ? mountFor(s.doc, slot.id, slot.hint) : null
  const own = s.doc.gear?.[slot.id]
  const base: GearMount = own ?? found?.mount ?? { on: [] }
  const parts = s.doc.parts.map((p) => p.name)
  const commit = (label: string, patch: Partial<GearMount>, merge?: string) => rigsStore.getState().commit(s.path, label, (d) => withMount(d, slot.id, base, patch), merge ? { merge } : {})
  const showsHere = own?.show !== false
  const inventoryShows = !!slot.hint
  return (
    <Section title={slot.name} icon={Shirt} storageKey="gear.slot">
      {!inventoryShows ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-fg-muted">Things in {slot.name} don&apos;t show on characters in this game (a ring, a potion belt). That is the slot&apos;s choice, in Data.</p>
          <Button size="sm" variant="secondary" onClick={() => slot.kinds.forEach((k) => changeInventory(k, `${slot.name} shows on characters`, (inv) => ({ ...inv, slots: inv.slots.map((x) => (x.id === slot.id ? { ...x, shows: slot.id } : x)) })))}>
            Show it on characters
          </Button>
        </div>
      ) : (
        <>
          {found?.guessed ? (
            <div className="flex items-center gap-2 rounded-md bg-info-soft px-2 py-1.5 text-xs text-fg-muted">
              <span className="min-w-0 flex-1">Placed by a guess from “{slot.hint}”.</span>
              <Button size="sm" variant="ghost" onClick={() => commit(`Keep where ${slot.name} goes`, {})}>
                Keep
              </Button>
            </div>
          ) : !found && showsHere ? (
            <p className="rounded-md bg-warning-soft px-2 py-1.5 text-xs text-warning">Choose the part it rides on: nothing on this character matches “{slot.hint}”.</p>
          ) : null}
          <Field label="Rides on">
            <PartsPicker value={base.on} parts={parts} label="Rides on" empty="Choose a part" onChange={(on) => commit(`${slot.name} rides on ${on.join(', ') || 'nothing'}`, { on })} />
          </Field>
          <Field label="Drawn">
            <SegmentedControl
              size="sm"
              value={base.behind ? 'behind' : 'front'}
              onValueChange={(v) => commit(`${slot.name} drawn ${v === 'behind' ? 'behind' : 'in front'}`, { behind: v === 'behind' ? true : undefined })}
              options={[{ value: 'front', label: 'In front' }, { value: 'behind', label: 'Behind' }]}
              aria-label="Drawn in front or behind"
            />
          </Field>
          <Field label="of">
            <Select value={base.of ?? OWN_PART} onValueChange={(v) => commit(`${slot.name} drawn with ${v === OWN_PART ? 'its part' : v}`, { of: v === OWN_PART ? undefined : v })} options={[{ value: OWN_PART, label: 'The part it rides on' }, ...parts.map((p) => ({ value: p, label: p }))]} aria-label="In front of or behind which part" className="w-full" />
          </Field>
          <Field label="Hides">
            <PartsPicker value={base.hides ?? []} parts={parts} label="Hides" empty="Nothing" onChange={(hides) => commit(`${slot.name} hides ${hides.join(', ') || 'nothing'}`, { hides: hides.length ? hides : undefined })} />
          </Field>
          {report?.problem && report.problem !== 'the item has no look to draw' ? <p className="text-xs text-warning">{report.problem[0]!.toUpperCase() + report.problem.slice(1)}.</p> : null}
          <More id="gear.slot" changed={!!base.at || !!base.rot || !showsHere}>
            <Field label="Point" hint="Where on the part a held item's grip goes (in the part's picture). Clothes drawn the size of the part need none.">
              <FieldRow>
                <NumberField value={base.at?.[0] ?? 0} step={0.5} label="X" aria-label="Point x" onCommit={(x) => commit(`${slot.name} point`, { at: [x, base.at?.[1] ?? 0] }, `gear-at:${slot.id}`)} />
                <NumberField value={base.at?.[1] ?? 0} step={0.5} label="Y" aria-label="Point y" onCommit={(y) => commit(`${slot.name} point`, { at: [base.at?.[0] ?? 0, y] }, `gear-at:${slot.id}`)} />
              </FieldRow>
            </Field>
            {base.at ? (
              <div className="flex justify-end">
                <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => commit(`${slot.name}: no point`, { at: undefined })}>
                  No point
                </Button>
              </div>
            ) : null}
            <Field label="Turn">
              <NumberField value={base.rot ?? 0} step={5} unit="°" aria-label="Turn" onCommit={(rot) => commit(`Turn ${slot.name}`, { rot: rot || undefined }, `gear-rot:${slot.id}`)} />
            </Field>
            <Field label="Shown here">
              <Switch checked={showsHere} onCheckedChange={(on) => commit(on ? `Show ${slot.name} on this character` : `Hide ${slot.name} on this character`, { show: on ? undefined : false })} aria-label="Shown on this character" />
            </Field>
          </More>
        </>
      )}
    </Section>
  )
}

function ItemSection({ s, slot, item, t, patch, view, report, look, error, views }: { s: Session; slot: GearSlot; item: GearItem | null; t: TryOn; patch: (p: Partial<TryOn>) => void; view: RigView | null; report: ReturnType<typeof wearGear>['report'][string] | undefined; look: GearLook | null; error: string | null; views: (RigView | null)[] }) {
  if (!item) return null
  const found = mountFor(s.doc, slot.id, slot.hint || slot.id)
  const base: GearMount = s.doc.gear?.[slot.id] ?? found?.mount ?? { on: [] }
  const facing = t.perFacing && view ? (viewSource(s.doc, view).mirrored ? viewSource(s.doc, view).source : view) : null
  const fit = fitValues(s.doc.gear, slot.id, item.ref, facing)
  const set = (label: string, p: { x?: number; y?: number; rot?: number; behind?: boolean | undefined }, merge?: string) =>
    rigsStore.getState().commit(s.path, label, (d) => withFit(d, slot.id, base, item.ref, facing, p), merge ? { merge } : {})
  const colors = look ? lookColors(look, 12) : []
  const swaps = new Map(item.colors.map(([a, b]) => [a, b]))
  const original = (c: string) => [...swaps.entries()].find(([, to]) => to === c)?.[0] ?? c
  const setColor = (from: string, to: string) => {
    const next: ColorSwap[] = [...item.colors.filter(([a]) => a !== from), ...(to.toLowerCase() !== from ? [[from, to.toLowerCase()] as ColorSwap] : [])]
    setRowValue(item, COLORS_FIELD, next.map(([a, b]) => ({ from: a, to: b })), `Recolor ${item.name}`)
  }
  const missing = report?.missing ?? []
  return (
    <Section title={item.name} storageKey="gear.item" actions={<Badge size="sm" variant="neutral">{item.table}</Badge>}>
      <Field label="Fit">
        <SegmentedControl
          size="sm"
          value={t.perFacing ? 'one' : 'all'}
          onValueChange={(v) => patch({ perFacing: v === 'one' })}
          options={[{ value: 'all', label: 'Every facing' }, { value: 'one', label: views.length > 1 ? facingWord(view) : 'This one', tooltip: 'Nudges only this facing (click a facing to pick it)' }]}
          aria-label="Which facings a nudge changes"
        />
      </Field>
      <Field label="Move">
        <FieldRow>
          <NumberField value={fit.x} step={1} precision={0} label="X" aria-label="Move x" onCommit={(x) => set(`Move ${item.name}`, { x }, `gear-fit:${item.ref}`)} />
          <NumberField value={fit.y} step={1} precision={0} label="Y" aria-label="Move y" onCommit={(y) => set(`Move ${item.name}`, { y }, `gear-fit:${item.ref}`)} />
        </FieldRow>
      </Field>
      <Field label="Turn">
        <NumberField value={fit.rot} step={5} unit="°" aria-label="Turn the item" onCommit={(rot) => set(`Turn ${item.name}`, { rot }, `gear-fit:${item.ref}`)} />
      </Field>
      <Field label="Drawn">
        <Select
          value={fit.behind === undefined ? 'slot' : fit.behind ? 'behind' : 'front'}
          onValueChange={(v) => set(`${item.name} drawn ${v === 'slot' ? 'as the slot says' : v}`, { behind: v === 'slot' ? undefined : v === 'behind' })}
          options={[{ value: 'slot', label: 'As the slot says' }, { value: 'front', label: 'In front' }, { value: 'behind', label: 'Behind' }]}
          aria-label="Item drawn in front or behind"
          className="w-full"
        />
      </Field>
      {s.doc.gear?.[slot.id]?.fits?.[item.ref] ? (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => rigsStore.getState().commit(s.path, `Reset ${item.name}'s fit`, (d) => withMount(d, slot.id, base, { fits: Object.fromEntries(Object.entries(base.fits ?? {}).filter(([k]) => k !== item.ref)) }))}>
            Reset the fit
          </Button>
        </div>
      ) : null}
      <Field label="Look" hint="How it looks on a character: a picture, or a sprite sheet with a drawing per facing. Empty: its picture.">
        <ValueControl spec={{ type: 'asset', kind: 'image' }} value={item.worn} aria-label="Worn look" onCommit={(v) => setRowValue(item, WORN_FIELD, v, `${item.name}: worn look`)} />
      </Field>
      {!item.worn && item.picture ? <p className="-mt-1 pl-[var(--field-label-width)] text-xs text-fg-subtle">Uses its picture for now.</p> : null}
      {!item.worn && !item.picture ? <p className="text-xs text-warning">It has no picture to draw yet.</p> : null}
      {error ? <p className="text-xs text-danger">The look could not be read: {error}</p> : null}
      {colors.length ? (
        <Field label="Colors" alignTop hint="Click a color to change it on this item only (an iron sword made gold): the drawing stays shared.">
          <div className="flex flex-wrap gap-1">
            {colors.map((c) => {
              const from = original(c)
              return (
                <Popover key={c}>
                  <PopoverTrigger asChild>
                    <button type="button" aria-label={`Color ${c}`} className={cn('size-5 rounded-sm border', swaps.has(from) ? 'border-accent-line' : 'border-line')} style={{ background: c }} />
                  </PopoverTrigger>
                  <PopoverContent className="w-60">
                    <ColorPicker value={c} onCommit={(v) => setColor(from, v)} onChange={() => {}} />
                  </PopoverContent>
                </Popover>
              )
            })}
            {item.colors.length ? <IconButton label="Back to its own colors" icon={RotateCcw} onClick={() => setRowValue(item, COLORS_FIELD, [], `${item.name}: own colors`)} /> : null}
          </div>
        </Field>
      ) : null}
      {missing.length ? (
        <p className="flex items-start gap-1.5 text-xs text-fg-muted">
          <TriangleAlert size={13} strokeWidth={ICON_STROKE} aria-hidden className="mt-0.5 shrink-0 text-warning" />
          No drawing for {missing.map(facingWord).join(', ').toLowerCase()}: its first drawing shows there.
        </p>
      ) : null}
      <Button size="sm" variant="accent" icon={Sparkles} onClick={() => tagForAi(
        { kind: 'gear', ref: { path: s.path, slot: slot.id, item: item?.ref ?? null }, name: item?.name ?? slot.name, facts: gearFacts(s.path, slot, item, views) },
        { before: 'Make ', after: ` fit this character (size, palette, pixel density), then check it in every animation.${missing.length ? ` It has no drawing for ${missing.join(', ')}: draw those so it fits.` : ''}` },
      )}>
        Ask AI about this
      </Button>
    </Section>
  )
}
