/**
 * The timeline: frames across, parts down. Each frame is as wide as it is
 * held (drag a frame's right edge in the ruler to hold it longer: uneven
 * timing is what makes pixel animation read). Diamonds are keys: click to
 * select (Shift for more), drag to move them, right-click for easing, copy,
 * paste and holds. Click anywhere to go to that frame; double-click a part's
 * row to key it there. Events (moments such as "footstep" or "hit") sit in
 * their own lane: double-click it to add one. A part's chevron shows its
 * property groups (move, turn, reach, size, look, smear).
 *
 * Keyboard (timeline focused): Left / Right frames, Shift+Left / Right moves
 * selected keys, K keys, Delete removes keys, Space plays.
 */
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { capturePointer } from '../model/capture'
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronRight as Chevron,
  Copy,
  Diamond,
  Flag,
  Layers,
  ClipboardPaste,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  Trash2,
  Ghost,
  Wand2,
  Wind,
  Minus,
} from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  ICON_STROKE,
  IconButton,
  Input,
  NumberField,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import type { RigAnimation, RigEase } from '@shared/rig/format'
import { mergedKeys } from '@shared/rig/evaluate'
import {
  addEvent,
  deleteKeys,
  easeAt,
  holdOf,
  insertFrames,
  keysAt,
  moveEvent,
  moveKeys,
  PROP_GROUP_IDS,
  PROP_GROUPS,
  removeEvent,
  removeFrames,
  setHold,
  setKeyEase,
  setLength,
  type KeyRef,
  type PropGroup,
} from '@shared/rig/keys'
import { anticipate, overshoot, smearOn, squashAndStretch, SPRING_PRESETS, type SpringPreset } from '@shared/rig/craft'
import { characterStore, useCharacter } from '../character-store'
import { editAnimation, makeFacingVersion } from '../actions'
import { copySelectedKeys, deleteSelectedKeys, keySelected, pasteKeysHere, stepFrame } from '../keyboard'
import { viewRigOf } from '../model/frames'
import { useSession, type Session } from '../session'
import { applySpring } from '../parts/PartsPanel'
import { AnimationMenu } from './AnimationMenu'
import { EASE_INFO, EASE_ORDER, EaseIcon } from './ease'

const TICK_W = 20
const ROW_H = 24
const GUTTER = 168
const EVENT_SUGGESTIONS = ['footstep', 'hit', 'swing', 'land', 'jump', 'cast', 'blink']

interface TRow {
  kind: 'part' | 'group'
  part: string
  depth: number
  group?: PropGroup
  /** The part plays from the base animation (this one is a layer over it). */
  base: boolean
}

const keyId = (r: Pick<KeyRef, 'part' | 'frame'>) => `${r.part}|${r.frame}`

export function Timeline() {
  const s = useSession()
  const anim = s.anim
  const keys = useCharacter((st) => st.keys)
  const playing = useCharacter((st) => st.playing)
  const autoKey = useCharacter((st) => st.autoKey)
  const flash = useCharacter((st) => (st.flash?.path === s.path ? st.flash : null))
  const preview = useCharacter((st) => st.preview)
  const height = useCharacter((st) => st.timelineHeight)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [holdDrag, setHoldDrag] = useState<{ frame: number; hold: number } | null>(null)
  const [keyDrag, setKeyDrag] = useState<{ delta: number } | null>(null)
  const [eventEdit, setEventEdit] = useState<{ frame: number; name: string | null; x: number } | null>(null)
  const [menuFrame, setMenuFrame] = useState(0)
  const [avail, setAvail] = useState(600)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setAvail(el.clientWidth))
    observer.observe(el)
    setAvail(el.clientWidth)
    return () => observer.disconnect()
  }, [anim === null])

  if (!anim || !s.animation) return <NoAnimation s={s} />

  const frames = Math.max(1, Math.round(anim.frames))
  const holds = Array.from({ length: frames }, (_, f) => (holdDrag?.frame === f ? holdDrag.hold : holdOf(anim, f)))
  const ticks = holds.reduce((a, b) => a + b, 0)
  // Frames fill the width when there are few; never narrower than a readable cell.
  const tw = Math.max(TICK_W, Math.min(44, Math.floor((avail - GUTTER - 48) / Math.max(1, ticks))))
  const xs: number[] = []
  let acc = 0
  for (let f = 0; f < frames; f++) {
    xs.push(acc)
    acc += holds[f]! * tw
  }
  const width = acc
  const frameAt = (x: number) => {
    if (x < 0) return 0
    for (let f = frames - 1; f >= 0; f--) if (x >= xs[f]!) return x >= width ? Math.min(511, frames - 1 + Math.ceil((x - width) / tw)) : f
    return 0
  }
  const changed = !!flash?.animations.some((a) => a === s.target?.key)

  return (
    <section aria-label="Timeline" className={cn('@container/tl relative flex shrink-0 flex-col border-t border-line bg-panel', changed && 'char-flash-timeline')} style={{ height }} data-testid="timeline">
      <ResizeHandle />
      <Toolbar s={s} anim={anim} playing={playing} autoKey={autoKey} disabled={!!preview} />
      <div className="relative min-h-0 flex-1">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              ref={scrollRef}
              className="absolute inset-0 overflow-auto outline-none"
              role="grid"
              aria-label={`Keys of ${s.animation}: frames across, parts down`}
              aria-rowcount={0}
              tabIndex={0}
              onContextMenu={(e) => {
                const el = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')
                const host = scrollRef.current!.querySelector<HTMLElement>('[data-grid]')
                if (host) setMenuFrame(frameAt(e.clientX - host.getBoundingClientRect().left))
                if (el) {
                  const [part, f] = el.dataset.key!.split('|')
                  const ref = { part: part!, frame: Number(f) }
                  if (!keys.some((k) => keyId(k) === keyId(ref))) characterStore.getState().set({ keys: [ref] })
                }
              }}
              onKeyDown={(e: ReactKeyboardEvent) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  const d = e.key === 'ArrowLeft' ? -1 : 1
                  if (e.shiftKey && keys.length) {
                    const min = Math.min(...keys.map((k) => k.frame))
                    if (min + d < 0) return
                    if (editAnimation(s, `Move ${keys.length === 1 ? 'key' : 'keys'}`, (a) => moveKeys(a, keys, d), { merge: 'move-keys' })) characterStore.getState().set({ keys: keys.map((k) => ({ ...k, frame: k.frame + d })) })
                  } else stepFrame(s, d)
                }
              }}
            >
              <Grid
                s={s}
                anim={anim}
                xs={xs}
                holds={holds}
                tw={tw}
                width={width}
                frames={frames}
                keys={keys}
                keyDrag={keyDrag}
                setKeyDrag={setKeyDrag}
                frameAt={frameAt}
                setHoldDrag={setHoldDrag}
                onEvent={(frame, name, x) => setEventEdit({ frame, name, x })}
                flashParts={flash?.parts ?? []}
              />
            </div>
          </ContextMenuTrigger>
          <KeyMenu s={s} anim={anim} frame={menuFrame} keys={keys} />
        </ContextMenu>
        <EventPopover s={s} edit={eventEdit} onClose={() => setEventEdit(null)} />
      </div>
    </section>
  )
}

/** Drag the timeline's top edge to give it more or less room (remembered). */
function ResizeHandle() {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Timeline height: drag to resize"
      className="absolute inset-x-0 -top-1 z-30 h-2 cursor-row-resize hover:bg-accent/40"
      onPointerDown={(e) => {
        e.preventDefault()
        const target = e.currentTarget
        capturePointer(target, e.pointerId)
        const startY = e.clientY
        const start = characterStore.getState().timelineHeight
        const move = (ev: PointerEvent) => characterStore.getState().set({ timelineHeight: Math.max(150, Math.min(Math.round(window.innerHeight * 0.6), start + startY - ev.clientY)) })
        const up = () => {
          target.removeEventListener('pointermove', move)
          target.removeEventListener('pointerup', up)
        }
        target.addEventListener('pointermove', move)
        target.addEventListener('pointerup', up)
      }}
    />
  )
}

function NoAnimation({ s }: { s: Session }) {
  return (
    <section aria-label="Timeline" className="flex h-[236px] shrink-0 flex-col border-t border-line bg-panel" data-testid="timeline">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
        <AnimationMenu s={s} />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-sm text-fg-muted">This character has no animations yet.</p>
        <p className="max-w-md text-xs text-fg-subtle">Make one and pose the character on its frames, or start from a ready-made motion fitted to this character (walk, run, attack…). The AI can animate it too.</p>
        <div className="flex gap-2 pt-1">
          <OpenAnimationMenuHint />
        </div>
      </div>
    </section>
  )
}

function OpenAnimationMenuHint() {
  return (
    <span className="flex items-center gap-1 text-xs text-fg-subtle">
      Use the <b className="font-medium text-fg-muted">animation menu</b> above <ArrowRight size={12} aria-hidden className="-rotate-90" /> New animation, or Starter motions
    </span>
  )
}

function Toolbar({ s, anim, playing, autoKey, disabled }: { s: Session; anim: RigAnimation; playing: boolean; autoKey: boolean; disabled: boolean }) {
  const store = characterStore.getState()
  const sel = s.ui.selection
  const keyedHere = useMemo(() => keysAt(anim, [s.frame]).length > 0, [anim, s.frame])
  const ms = Math.round((anim.frames > 0 ? anim.holds ? anim.holds.slice(0, anim.frames).reduce((a, b) => a + b, 0) + Math.max(0, anim.frames - anim.holds.length) : anim.frames : 1) * (1000 / anim.fps))
  const craft = (label: string, run: (a: RigAnimation) => ReturnType<typeof anticipate>) => {
    let note = ''
    let jump: number | undefined
    const ok = editAnimation(s, label, (a) => {
      const r = run(a)
      if (!r.ok) throw new Error(r.error)
      note = r.note
      jump = r.frame
      return r.value
    })
    if (ok) {
      toast.success(note, { id: 'character-craft' })
      if (jump !== undefined) store.patchUi(s.path, { frame: jump })
    }
  }
  const rig = viewRigOf(s.doc, s.view)
  const root = rig.parts.find((p) => !p.parent)?.name ?? ''
  const angleAt = (f: number) => {
    const part = sel[0]
    if (!part) return null
    const t = s.frames.ticksOf(anim, s.view, s.animation!)
    return s.frames.placeUnmirrored(s.view, anim, s.animation!, t.tickOfFrame[f] ?? 0)[part]?.angle ?? null
  }
  const perFacing = s.target?.perFacing
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2" role="toolbar" aria-label="Animation">
      <AnimationMenu s={s} />
      {s.views.length && !perFacing && !disabled ? (
        <Tooltip content={`“${s.animation}” is shared by every facing. Make a version just for ${s.view} to pose it differently there.`}>
          <Button size="sm" variant="ghost" className="text-fg-subtle" onClick={() => makeFacingVersion(s)}>
            All facings
          </Button>
        </Tooltip>
      ) : s.views.length && perFacing ? (
        <Tooltip content={`This version of “${s.animation}” plays only facing ${s.target!.key.split('@')[1]}`}><span className="shrink-0 px-1 text-xs whitespace-nowrap text-fg-subtle">this direction</span></Tooltip>
      ) : null}
      <span aria-hidden className="mx-1 h-4 w-px bg-line" />
      <IconButton label="First frame" shortcut="Home" icon={SkipBack} className="hidden @min-[820px]/tl:flex" onClick={() => store.patchUi(s.path, { frame: 0 })} />
      <IconButton label="Previous frame" shortcut="," icon={ChevronLeft} onClick={() => stepFrame(s, -1)} />
      <IconButton label={playing ? 'Pause' : 'Play at game speed'} shortcut="Space" icon={playing ? Pause : Play} pressed={playing} onClick={() => store.set({ playing: !playing })} data-testid="timeline-play" />
      <IconButton label="Next frame" shortcut="." icon={ChevronRight} onClick={() => stepFrame(s, 1)} />
      <span className="w-12 shrink-0 text-center text-xs whitespace-nowrap text-fg-muted tabular" aria-live="polite">
        {s.frame} / {anim.frames}
      </span>
      <IconButton
        label={anim.loop ? 'Loops (click: plays once)' : 'Plays once (click: loops)'}
        icon={Repeat}
        pressed={anim.loop}
        disabled={disabled}
        onClick={() => editAnimation(s, anim.loop ? 'Play once' : 'Loop', (a) => ({ ...a, loop: !a.loop }))}
      />
      <span aria-hidden className="mx-1 h-4 w-px bg-line" />
      <Tooltip content="Frames per second: how fast frames change in the game">
        <span className="flex shrink-0 items-center gap-1">
          <span className="w-11">
          <NumberField value={anim.fps} min={1} max={60} step={1} disabled={disabled} onChange={(v) => editAnimation(s, 'Change speed', (a) => ({ ...a, fps: v }), { merge: 'fps' })} aria-label="Frames per second" />
          </span>
          <span className="text-2xs text-fg-subtle">fps</span>
        </span>
      </Tooltip>
      <Tooltip content="Length in frames">
        <span className="flex shrink-0 items-center gap-1">
          <span className="w-11">
          <NumberField value={anim.frames} min={1} max={512} step={1} disabled={disabled} onChange={(v) => editAnimation(s, 'Change length', (a) => setLength(a, v), { merge: 'length' })} aria-label="Length in frames" />
          </span>
          <span className="text-2xs text-fg-subtle">fr</span>
        </span>
      </Tooltip>
      <span className="hidden text-xs whitespace-nowrap text-fg-subtle tabular @min-[880px]/tl:inline">{(ms / 1000).toFixed(2)} s</span>
      {anim.over ? (
        <Tooltip content={`A layer: it plays over “${anim.over.animation}”, which keeps moving the parts this one does not key`}>
          <span className="ml-1 flex items-center gap-1 rounded-sm bg-info-soft px-1.5 py-0.5 text-2xs text-info">
            <Layers size={11} strokeWidth={2} aria-hidden />
            over {anim.over.animation}
          </span>
        </Tooltip>
      ) : null}
      <span className="flex-1" />
      <Tooltip content={autoKey ? 'Auto-key is on: posing on a frame keys it' : 'Auto-key is off: only existing keys change; press K to key'}>
        <button
          type="button"
          aria-pressed={autoKey}
          data-testid="autokey"
          onClick={() => store.set({ autoKey: !autoKey })}
          className={cn('flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs whitespace-nowrap transition-colors duration-100', autoKey ? 'bg-danger-soft text-danger' : 'text-fg-subtle hover:bg-hover hover:text-fg')}
        >
          <span className={cn('size-2 rounded-full', autoKey ? 'bg-danger' : 'border border-fg-subtle')} aria-hidden />
          Auto-key
        </button>
      </Tooltip>
      <IconButton label={sel.length ? `Key ${sel.length === 1 ? sel[0] : `the ${sel.length} selected parts`} here` : 'Key the whole pose here'} shortcut="K" icon={Diamond} disabled={disabled} onClick={() => keySelected(s)} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" icon={Wand2} trailingIcon={ChevronDown} disabled={disabled} aria-label="Craft: wind-up, overshoot, squash, smear, follow-through">
            <span className="hidden @min-[760px]/tl:inline">Craft</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel>{sel.length ? `On ${sel.length === 1 ? sel[0] : `${sel.length} parts`}, frame ${s.frame}` : `Select parts first; frame ${s.frame}`}</DropdownMenuLabel>
          <CraftItem label="Wind-up before this key" hint="Moves the other way first, held a beat (anticipation)" disabled={!sel.length || !keyedHere} onSelect={() => craft(`Wind-up before frame ${s.frame}`, (a) => anticipate(rig, a, s.frame, sel))} />
          <CraftItem label="Overshoot after this key" hint="Goes a little past, then settles" disabled={!sel.length || !keyedHere} onSelect={() => craft(`Overshoot after frame ${s.frame}`, (a) => overshoot(rig, a, s.frame, sel))} />
          <CraftItem label="Squash and stretch here" hint={`Stretches into this frame, squashes on it (${sel[0] ?? root})`} disabled={!rig.parts.length} onSelect={() => craft(`Squash on frame ${s.frame}`, (a) => squashAndStretch(a, s.frame, sel[0] ?? root))} />
          <CraftItem label="Smear on this frame" hint="An arc of motion behind a fast swing" disabled={sel.length !== 1} onSelect={() => craft(`Smear on frame ${s.frame}`, (a) => smearOn(a, s.frame, sel[0]!, angleAt))} />
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger icon={Wind}>Follow-through on {sel.length ? (sel.length === 1 ? sel[0] : `${sel.length} parts`) : 'a chain'}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-72">
              <DropdownMenuLabel>Parts trail behind and settle on their own (scarves, tails, capes)</DropdownMenuLabel>
              {(Object.keys(SPRING_PRESETS) as SpringPreset[]).map((id) => (
                <DropdownMenuItem key={id} disabled={!sel.length} onSelect={() => applySpring(s, sel, id)}>
                  <span className="flex flex-col">
                    <span>{SPRING_PRESETS[id].label}</span>
                    <span className="text-2xs text-fg-subtle">{SPRING_PRESETS[id].hint}</span>
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!sel.length} onSelect={() => applySpring(s, sel, null)}>
                None
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={Plus} onSelect={() => editAnimation(s, `Insert a frame at ${s.frame}`, (a) => insertFrames(a, s.frame, 1))}>
            Insert a frame here
          </DropdownMenuItem>
          <DropdownMenuItem icon={Minus} disabled={anim.frames <= 1} onSelect={() => editAnimation(s, `Remove frame ${s.frame}`, (a) => removeFrames(a, s.frame, 1))}>
            Remove this frame
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton label="Onion skin: frames before (blue) and after (green)" shortcut="O" icon={Ghost} className="hidden @min-[740px]/tl:flex" pressed={useCharacter.getState().overlays.onion} onClick={() => store.setOverlay('onion', !characterStore.getState().overlays.onion)} />
    </div>
  )
}

function CraftItem({ label, hint, disabled, onSelect }: { label: string; hint: string; disabled?: boolean; onSelect(): void }) {
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect}>
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-2xs text-fg-subtle">{hint}</span>
      </span>
    </DropdownMenuItem>
  )
}

const Grid = memo(function Grid({
  s,
  anim,
  xs,
  holds,
  tw,
  width,
  frames,
  keys,
  keyDrag,
  setKeyDrag,
  frameAt,
  setHoldDrag,
  onEvent,
  flashParts,
}: {
  s: Session
  anim: RigAnimation
  xs: number[]
  holds: number[]
  tw: number
  width: number
  frames: number
  keys: KeyRef[]
  keyDrag: { delta: number } | null
  setKeyDrag(d: { delta: number } | null): void
  frameAt(x: number): number
  setHoldDrag(d: { frame: number; hold: number } | null): void
  onEvent(frame: number, name: string | null, x: number): void
  flashParts: string[]
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  const rig = viewRigOf(s.doc, s.view)
  const merged = mergedKeys(anim)
  const expanded = s.ui.expanded
  const layer = anim.over ? new Set(anim.over.parts ?? [...merged.keys()]) : null
  const rows: TRow[] = useMemo(() => {
    const byParent = new Map<string | null, string[]>()
    for (const p of rig.parts) byParent.set(p.parent, [...(byParent.get(p.parent) ?? []), p.name])
    const out: TRow[] = []
    const walk = (parent: string | null, depth: number) => {
      for (const name of byParent.get(parent) ?? []) {
        out.push({ kind: 'part', part: name, depth, base: !!layer && !layer.has(name) })
        if (expanded.includes(name)) for (const g of PROP_GROUP_IDS) out.push({ kind: 'group', part: name, depth: depth + 1, group: g, base: !!layer && !layer.has(name) })
        walk(name, depth + 1)
      }
    }
    walk(null, 0)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig.parts, expanded.join('|'), layer ? [...layer].join('|') : ''])
  const selected = new Set(keys.map(keyId))
  const xOf = (frame: number) => (frame < xs.length ? xs[frame]! + (holds[frame]! * tw) / 2 : width + (frame - xs.length + 0.5) * tw)
  const gridX = (clientX: number) => clientX - (gridRef.current?.getBoundingClientRect().left ?? 0)
  const goTo = (frame: number, part?: string) => {
    characterStore.getState().set({ playing: false })
    characterStore.getState().patchUi(s.path, (ui) => ({ frame: Math.min(frames - 1, frame), ...(part ? { selection: [part] } : {}) }))
  }

  const framesOfRow = (row: TRow): number[] => {
    const props = merged.get(row.part)
    if (!props) return []
    const set = new Set<number>()
    for (const [prop, list] of props) {
      if (row.kind === 'group' && !(PROP_GROUPS[row.group!].props as readonly string[]).includes(prop)) continue
      for (const k of list) set.add(k.f)
    }
    return [...set].sort((a, b) => a - b)
  }

  const startKeyDrag = (event: ReactPointerEvent, ref: KeyRef) => {
    event.stopPropagation()
    if (event.button !== 0) return
    const already = selected.has(keyId(ref))
    let current = keys
    if (event.shiftKey || event.ctrlKey || event.metaKey) current = already ? keys.filter((k) => keyId(k) !== keyId(ref)) : [...keys, ref]
    else if (!already) current = [ref]
    characterStore.getState().set({ keys: current })
    goTo(ref.frame, ref.part)
    const startFrame = frameAt(gridX(event.clientX))
    const target = event.currentTarget as HTMLElement
    capturePointer(target, event.pointerId)
    let delta = 0
    const min = Math.min(...current.map((k) => k.frame))
    const move = (e: PointerEvent) => {
      const d = Math.max(-min, frameAt(gridX(e.clientX)) - startFrame)
      if (d !== delta) {
        delta = d
        setKeyDrag({ delta })
      }
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      setKeyDrag(null)
      if (delta && current.length) {
        if (editAnimation(s, `Move ${current.length === 1 ? 'key' : `${current.length} keys`} by ${delta} ${Math.abs(delta) === 1 ? 'frame' : 'frames'}`, (a) => moveKeys(a, current, delta))) {
          characterStore.getState().set({ keys: current.map((k) => ({ ...k, frame: k.frame + delta })) })
          goTo(ref.frame + delta)
        }
      }
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const startHoldDrag = (event: ReactPointerEvent, frame: number) => {
    event.stopPropagation()
    event.preventDefault()
    const target = event.currentTarget as HTMLElement
    capturePointer(target, event.pointerId)
    let hold = holds[frame]!
    const move = (e: PointerEvent) => {
      const next = Math.max(1, Math.min(60, Math.round((gridX(e.clientX) - xs[frame]!) / tw)))
      if (next !== hold) {
        hold = next
        setHoldDrag({ frame, hold })
      }
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      setHoldDrag(null)
      if (hold !== holdOf(anim, frame)) editAnimation(s, `Hold frame ${frame} for ${hold}`, (a) => setHold(a, frame, hold))
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
  }

  const startEventDrag = (event: ReactPointerEvent, frame: number, name: string) => {
    event.stopPropagation()
    const target = event.currentTarget as HTMLElement
    capturePointer(target, event.pointerId)
    const start = frameAt(gridX(event.clientX))
    let to = frame
    let moved = false
    const move = (e: PointerEvent) => {
      const f = Math.max(0, Math.min(frames - 1, frame + frameAt(gridX(e.clientX)) - start))
      if (f !== to) {
        to = f
        moved = true
        target.style.transform = `translateX(${xOf(f) - xOf(frame)}px)`
      }
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.style.transform = ''
      if (moved && to !== frame) editAnimation(s, `Move event ${name}`, (a) => moveEvent(a, frame, name, to))
      else onEvent(frame, name, xOf(frame))
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
  }

  const cells = (
    <div className="pointer-events-none absolute inset-y-0 left-0" style={{ width }}>
      {xs.map((x, f) => (
        <div key={f} className={cn('absolute inset-y-0 border-r border-line/60', f === s.frame && 'bg-accent-soft/60')} style={{ left: x, width: holds[f]! * tw }} />
      ))}
    </div>
  )

  return (
    <div className="relative" style={{ width: GUTTER + width + 40, minHeight: '100%' }}>
      {/* Ruler */}
      <div className="sticky top-0 z-20 flex h-6 border-b border-line bg-panel">
        <div className="sticky left-0 z-10 flex w-[168px] shrink-0 items-center border-r border-line bg-panel px-2 text-2xs text-fg-subtle">Frame · hold</div>
        <div ref={gridRef} data-grid className="relative" style={{ width }}>
          {xs.map((x, f) => (
            <div
              key={f}
              className={cn('absolute inset-y-0 flex cursor-pointer items-center justify-center border-r border-line text-2xs tabular select-none', f === s.frame ? 'bg-accent text-accent-fg' : 'text-fg-subtle hover:bg-hover hover:text-fg')}
              style={{ left: x, width: holds[f]! * tw }}
              onPointerDown={() => goTo(f)}
              title={holds[f]! > 1 ? `Frame ${f}, shown for ${holds[f]} beats` : `Frame ${f}`}
            >
              {f}
              {holds[f]! > 1 ? <span className={cn('ml-0.5 text-[9px]', f === s.frame ? 'text-accent-fg/80' : 'text-warning')}>×{holds[f]}</span> : null}
              <span
                role="separator"
                aria-label={`Hold of frame ${f}: drag to show it longer or shorter`}
                className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-accent/60"
                onPointerDown={(e) => startHoldDrag(e, f)}
              />
            </div>
          ))}
        </div>
      </div>
      {/* Events */}
      <div className="flex h-5 border-b border-line">
        <div className="sticky left-0 z-10 flex w-[168px] shrink-0 items-center gap-1 border-r border-line bg-panel px-2 text-2xs text-fg-subtle">
          <Flag size={11} strokeWidth={2} aria-hidden /> Events
          <Tooltip content="Add an event on this frame (a moment the game reacts to: a footstep sound, the hit of an attack)">
            <button type="button" aria-label="Add an event" className="ml-auto rounded-sm px-0.5 hover:bg-hover hover:text-fg" onClick={() => onEvent(s.frame, null, xOf(s.frame))}>
              <Plus size={11} strokeWidth={2} />
            </button>
          </Tooltip>
        </div>
        <div className="relative" style={{ width }} onDoubleClick={(e) => onEvent(frameAt(gridX(e.clientX)), null, xOf(frameAt(gridX(e.clientX))))}>
          {cells}
          {anim.events.map(([f, name], i) => (
            <Tooltip key={`${f}-${name}-${i}`} content={`“${name}” on frame ${f}: click to rename or remove, drag to move`}>
              <button
                type="button"
                data-event={name}
                className="absolute top-0.5 flex h-4 max-w-24 -translate-x-1 items-center gap-0.5 truncate rounded-sm bg-warning-soft px-1 text-[10px] text-warning hover:bg-warning/30"
                style={{ left: xOf(f) - 4 }}
                onPointerDown={(e) => startEventDrag(e, f, name)}
              >
                <Flag size={9} strokeWidth={2.5} aria-hidden />
                {name}
              </button>
            </Tooltip>
          ))}
        </div>
      </div>
      {/* Whole pose */}
      <KeyRow
        label={<span className="font-medium text-fg-muted">Whole pose</span>}
        title="Keys of any part"
        frames={[...new Set(rows.filter((r) => r.kind === 'part').flatMap((r) => framesOfRow(r)))].sort((a, b) => a - b)}
        width={width}
        cells={cells}
        xOf={xOf}
        isSelected={(f) => rows.some((r) => r.kind === 'part' && selected.has(keyId({ part: r.part, frame: f })))}
        dragDelta={keyDrag?.delta ?? 0}
        summary
        onKeyDown={(e, f) => {
          const refs = keysAt(anim, [f])
          if (e.shiftKey) characterStore.getState().set({ keys: [...keys, ...refs] })
          else characterStore.getState().set({ keys: refs })
          goTo(f)
          if (refs.length) startKeyDrag(e, refs[0]!)
        }}
        onCell={(f) => goTo(f)}
        ease={(f) => easeAt(anim, null, f)}
      />
      {rows.map((row) => (
        <KeyRow
          key={`${row.part}:${row.group ?? ''}`}
          label={
            row.kind === 'part' ? (
              <span className="flex min-w-0 items-center gap-1" style={{ paddingLeft: row.depth * 10 }}>
                <button
                  type="button"
                  aria-label={s.ui.expanded.includes(row.part) ? `Hide the properties of ${row.part}` : `Show the properties of ${row.part}`}
                  aria-expanded={s.ui.expanded.includes(row.part)}
                  className="flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-faint hover:bg-hover hover:text-fg"
                  onClick={(e) => {
                    e.stopPropagation()
                    characterStore.getState().patchUi(s.path, (ui) => ({ expanded: ui.expanded.includes(row.part) ? ui.expanded.filter((n) => n !== row.part) : [...ui.expanded, row.part] }))
                  }}
                >
                  {s.ui.expanded.includes(row.part) ? <ChevronDown size={11} strokeWidth={2} /> : <Chevron size={11} strokeWidth={2} />}
                </button>
                <span className={cn('truncate', s.ui.selection.includes(row.part) ? 'text-fg' : 'text-fg-muted', row.base && 'text-fg-faint')}>{row.part}</span>
                {row.base ? <span className="truncate text-[10px] text-fg-faint">from {anim.over?.animation}</span> : null}
              </span>
            ) : (
              <span className="truncate text-fg-subtle" style={{ paddingLeft: row.depth * 10 + 20 }}>
                {PROP_GROUPS[row.group!].label}
              </span>
            )
          }
          title={row.kind === 'part' ? row.part : `${row.part}: ${PROP_GROUPS[row.group!].label.toLowerCase()}`}
          frames={framesOfRow(row)}
          width={width}
          cells={cells}
          xOf={xOf}
          selectedRow={row.kind === 'part' && s.ui.selection.includes(row.part)}
          flash={row.kind === 'part' && flashParts.includes(row.part)}
          dim={row.base}
          isSelected={(f) => selected.has(keyId({ part: row.part, frame: f }))}
          dragDelta={keyDrag && keys.some((k) => k.part === row.part) ? keyDrag.delta : 0}
          dragging={(f) => !!keyDrag && selected.has(keyId({ part: row.part, frame: f }))}
          onKeyDown={(e, f) => startKeyDrag(e, { part: row.part, frame: f, ...(row.kind === 'group' ? { props: PROP_GROUPS[row.group!].props } : {}) })}
          onCell={(f) => {
            goTo(f, row.part)
            characterStore.getState().set({ keys: [] })
          }}
          onCellDouble={() => {
            if (row.base) return toast.info(`${row.part} plays from “${anim.over?.animation}”`, { description: 'Key it here to take it over in this layer.', id: 'character-layer' })
            keySelected({ ...s, ui: { ...s.ui, selection: [row.part] } })
          }}
          onLabel={(e) => characterStore.getState().patchUi(s.path, (ui) => ({ selection: e.shiftKey || e.ctrlKey || e.metaKey ? (ui.selection.includes(row.part) ? ui.selection.filter((n) => n !== row.part) : [...ui.selection, row.part]) : [row.part] }))}
          ease={(f) => easeAt(anim, row.part, f)}
        />
      ))}
      {/* Playhead */}
      <div aria-hidden className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-accent" style={{ left: GUTTER + xOf(s.frame) }} />
    </div>
  )
})

function KeyRow({
  label,
  title,
  frames,
  width,
  cells,
  xOf,
  isSelected,
  dragDelta,
  dragging,
  onKeyDown,
  onCell,
  onCellDouble,
  onLabel,
  selectedRow,
  flash,
  dim,
  summary,
  ease,
}: {
  label: React.ReactNode
  title: string
  frames: number[]
  width: number
  cells: React.ReactNode
  xOf(f: number): number
  isSelected(f: number): boolean
  dragDelta: number
  dragging?(f: number): boolean
  onKeyDown(e: ReactPointerEvent, f: number): void
  onCell(f: number): void
  onCellDouble?(): void
  onLabel?(e: React.MouseEvent): void
  selectedRow?: boolean
  flash?: boolean
  dim?: boolean
  summary?: boolean
  ease(f: number): RigEase | null
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const frameFromEvent = (clientX: number) => {
    const grid = rowRef.current
    if (!grid) return 0
    const x = clientX - grid.getBoundingClientRect().left
    let best = 0
    let dist = Infinity
    for (let f = 0; f < 512; f++) {
      const c = xOf(f)
      if (c > width + 40) break
      const d = Math.abs(c - x)
      if (d < dist) [dist, best] = [d, f]
    }
    return best
  }
  return (
    <div className={cn('flex border-b border-line/50', summary && 'bg-raised/40', flash && 'char-flash-row')} style={{ height: ROW_H }} role="row" aria-label={title}>
      <div
        className={cn('sticky left-0 z-10 flex w-[168px] shrink-0 items-center border-r border-line px-2 text-xs', selectedRow ? 'bg-accent-soft' : 'bg-panel', onLabel && 'cursor-default hover:bg-hover')}
        onClick={onLabel}
        role="rowheader"
      >
        {label}
      </div>
      <div
        ref={rowRef}
        className={cn('relative', dim && 'opacity-50')}
        style={{ width }}
        onPointerDown={(e) => {
          if (e.button === 0) onCell(frameFromEvent(e.clientX))
        }}
        onDoubleClick={() => onCellDouble?.()}
      >
        {cells}
        {frames.slice(0, -1).map((f, i) => {
          const e = ease(f)
          const next = frames[i + 1]!
          return (
            <div
              key={`span-${f}`}
              aria-hidden
              title={e === 'step' ? 'Holds, then jumps at the next key' : undefined}
              className={cn('absolute top-1/2 -translate-y-1/2', e === 'step' ? 'h-0 border-t border-dashed border-fg-faint' : 'h-px bg-fg-faint')}
              style={{ left: xOf(f), width: xOf(next) - xOf(f) }}
            />
          )
        })}
        {frames.map((f) => {
          const sel = isSelected(f)
          const moving = dragging?.(f)
          const x = xOf(f)
          return (
            <span
              key={f}
              data-key={summary ? undefined : `${title.split(':')[0]}|${f}`}
              role="gridcell"
              aria-selected={sel}
              aria-label={`Key on frame ${f}`}
              className={cn(
                'absolute top-1/2 z-[1] size-[9px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border transition-colors duration-75',
                sel ? 'border-accent-hover bg-accent' : summary ? 'border-fg-subtle bg-fg-subtle' : 'border-fg-muted bg-fg-muted hover:border-fg hover:bg-fg',
              )}
              style={{ left: x, transform: moving && dragDelta ? `translate(calc(-50% + ${xOf(f + dragDelta) - xOf(f)}px), -50%) rotate(45deg)` : undefined }}
              onPointerDown={(e) => onKeyDown(e, f)}
            />
          )
        })}
      </div>
    </div>
  )
}

function KeyMenu({ s, anim, frame, keys }: { s: Session; anim: RigAnimation; frame: number; keys: KeyRef[] }) {
  const hasKeys = keys.length > 0
  const clipboard = useCharacter((st) => st.clipboard)
  const current = hasKeys ? easeAt(anim, keys[0]!.part, keys[0]!.frame) : null
  return (
    <ContextMenuContent className="min-w-60">
      <ContextMenuLabel>{hasKeys ? `${keys.length === 1 ? '1 key' : `${keys.length} keys`} selected` : `Frame ${frame}`}</ContextMenuLabel>
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={!hasKeys}>How it moves to the next key</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-72">
          {EASE_ORDER.map((e) => (
            <ContextMenuItem key={e} onSelect={() => editAnimation(s, `Ease: ${EASE_INFO[e].label.toLowerCase()}`, (a) => setKeyEase(a, keys, e))}>
              <span className={cn('flex items-center gap-2.5', current === e ? 'text-accent-hover' : '')}>
                <EaseIcon ease={e} />
                <span className="flex flex-col">
                  <span>{EASE_INFO[e].label}</span>
                  <span className="text-2xs text-fg-subtle">{EASE_INFO[e].hint}</span>
                </span>
              </span>
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuItem icon={Copy} shortcut="Mod+C" onSelect={() => copySelectedKeys(s)}>
        Copy keys
      </ContextMenuItem>
      <ContextMenuItem icon={ClipboardPaste} shortcut="Mod+V" disabled={!clipboard?.keys.length} onSelect={() => pasteKeysHere(s)}>
        Paste on frame {s.frame}
      </ContextMenuItem>
      <ContextMenuItem icon={Trash2} shortcut="Delete" disabled={!hasKeys} onSelect={() => deleteSelectedKeys(s)}>
        Delete keys
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger>Hold frame {frame}</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {[1, 2, 3, 4, 6].map((h) => (
            <ContextMenuItem key={h} onSelect={() => editAnimation(s, `Hold frame ${frame} for ${h}`, (a) => setHold(a, frame, h))}>
              {h === 1 ? 'Normal (1 beat)' : `${h} beats`}
              {holdOf(anim, frame) === h ? ' ✓' : ''}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem icon={Plus} onSelect={() => editAnimation(s, `Insert a frame at ${frame}`, (a) => insertFrames(a, frame, 1))}>
        Insert a frame before {frame}
      </ContextMenuItem>
      <ContextMenuItem icon={Minus} disabled={anim.frames <= 1} onSelect={() => editAnimation(s, `Remove frame ${frame}`, (a) => removeFrames(a, frame, 1))}>
        Remove frame {frame}
      </ContextMenuItem>
      {hasKeys ? null : (
        <ContextMenuItem icon={Trash2} disabled={!keysAt(anim, [frame]).length} onSelect={() => editAnimation(s, `Clear frame ${frame}`, (a) => deleteKeys(a, keysAt(a, [frame])))}>
          Clear the keys on frame {frame}
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  )
}

function EventPopover({ s, edit, onClose }: { s: Session; edit: { frame: number; name: string | null; x: number } | null; onClose(): void }) {
  const [value, setValue] = useState('')
  const open = edit !== null
  const save = (name: string) => {
    const n = name.trim()
    if (!edit || !n) return onClose()
    if (edit.name) editAnimation(s, `Rename event ${edit.name} to ${n}`, (a) => moveEvent(a, edit.frame, edit.name!, edit.frame, n))
    else editAnimation(s, `Add event ${n} on frame ${edit.frame}`, (a) => addEvent(a, edit.frame, n))
    onClose()
  }
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose()
        else setValue(edit?.name ?? '')
      }}
    >
      <PopoverAnchor asChild>
        <span className="pointer-events-none absolute top-7 h-0 w-0" style={{ left: GUTTER + (edit?.x ?? 0) }} />
      </PopoverAnchor>
      <PopoverContent padded side="bottom" align="center" className="w-64" onOpenAutoFocus={() => setValue(edit?.name ?? '')}>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            save(value)
          }}
        >
          <p className="text-xs text-fg-subtle">{edit?.name ? `Event on frame ${edit.frame}` : `New event on frame ${edit?.frame ?? 0}: a moment the game can react to`}</p>
          <Input autoFocus size="sm" value={value} placeholder="footstep" onChange={(e) => setValue(e.target.value)} aria-label="Event name" />
          <div className="flex flex-wrap gap-1">
            {EVENT_SUGGESTIONS.map((n) => (
              <button key={n} type="button" onClick={() => save(n)} className="rounded-sm bg-raised px-1.5 py-0.5 text-2xs text-fg-muted hover:bg-hover hover:text-fg">
                {n}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-1">
            {edit?.name ? (
              <Button
                size="sm"
                variant="ghost"
                icon={Trash2}
                onClick={() => {
                  editAnimation(s, `Remove event ${edit.name}`, (a) => removeEvent(a, edit.frame, edit.name!))
                  onClose()
                }}
              >
                Remove
              </Button>
            ) : null}
            <Button size="sm" variant="primary" type="submit" disabled={!value.trim()}>
              {edit?.name ? 'Rename' : 'Add'}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** In the rest pose the timeline gives way to a plain note. */
export function RestBar() {
  const s = useSession()
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-t border-line bg-panel px-3" data-testid="rest-bar">
      <p className="min-w-0 flex-1 truncate text-xs text-fg-subtle">
        <b className="font-medium text-warning">Rest pose:</b> how the character stands when nothing moves it. Every animation starts from it; changes here show in all {s.names.length || ''} animations.
      </p>
      <Button size="sm" variant="secondary" icon={Play} onClick={() => characterStore.getState().setMode('animate')}>
        Animate
      </Button>
    </div>
  )
}

