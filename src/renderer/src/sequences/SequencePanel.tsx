/**
 * The Sequence tab: a compact timeline for scene moments. Tracks down (by
 * object, then the camera and cue lanes), seconds across. Keys are dots:
 * click to select (Shift for more), drag to move them in time (one undo step
 * per drag; snapped to 1/20 s, Shift for free), right-click for how a value
 * arrives (its ease) or to delete. Click or drag on the ruler to scrub;
 * double-click a track to key it there.
 *
 * Key keeps what you changed in the view at the playhead: move, turn or
 * recolor an object while the timeline shows the sequence, press Key, and
 * the object goes back to its own place with a key holding where you put it.
 * The view shows the sequence at the playhead and goes back exactly as the
 * scene is when the tab is left (sequences/controller.ts).
 *
 * Keyboard (timeline focused): Space plays, K keys, Delete removes keys,
 * Left / Right step 1/20 s, Shift+Left / Right move the selected keys, Home / End.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import {
  AudioLines,
  Bolt,
  Camera,
  Clapperboard,
  Diamond,
  Hourglass,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SunDim,
  Trash2,
  TriangleAlert,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  Button,
  Checkbox,
  ColorField,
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
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  NumberField,
  PanelHeader,
  Popover,
  PopoverAnchor,
  PopoverContent,
  SegmentedControl,
  Select,
  Tooltip,
  VectorField,
  Collapse,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Entity } from '@shared/scene'
import { GAME_ACTIONS } from '@shared/gameplay/links'
import { ease as easeAt, easeNameOf } from '@shared/tween/ease'
import {
  isValueProperty,
  PROPERTY_INFO,
  sequenceLength,
  sequenceOf,
  type SequenceComponent,
  type SequenceKey,
  type SequenceProperty,
  type SequenceTrack,
} from '@shared/sequence/format'
import { deleteKeys, ensureTrack, moveKeys, removeTrack, setKey, setKeyFields, setLength, setLoop, tidyTime, type KeyRef } from '@shared/sequence/edit'
import { fullValue, valueAt, type FullValue, type Vec3 } from '@shared/sequence/evaluate'
import { entityValue, keyableProperties } from '@shared/sequence/scene-values'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { capturePointer } from '@/panels/character/model/capture'
import { EntityPicker } from '@/panels/inspector/EntityPicker'
import { ActionPicker } from '@/panels/controls/ActionPicker'
import { SoundParamPicker } from '@/sound/SoundParamPicker'
import { TRANSITION_INFO, TRANSITION_KINDS, isTransitionKind, isTransitionPicture } from '@shared/transition/format'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { beginKeyDrag, editSequence, keyValue } from './actions'
import { keepPending, keyNow, putBackPending, startSequencePreview, togglePlay, usePreviewInfo } from './controller'
import { pendingWords, trackTarget } from './preview'
import { useSequenceView } from './store'

const GUTTER = 184
/** Room before 0 s so a key at the start shows whole. */
const PAD = 10
const ROW_H = 24
/** Time snap while dragging (seconds); Shift drags freely. */
const SNAP = 0.05

/** Eases offered by name, in plain words; any other ease a key has is shown too. */
const EASES: readonly { value: string; label: string; hint: string }[] = [
  { value: 'smooth', label: 'Smooth', hint: 'Eases in and out' },
  { value: 'linear', label: 'Even', hint: 'The same speed all the way' },
  { value: 'easeIn', label: 'Speed up', hint: 'Starts slow, arrives fast (a fall, a slam)' },
  { value: 'easeOut', label: 'Slow down', hint: 'Starts fast, settles (a door swinging open)' },
  { value: 'cubicInOut', label: 'Strong ease', hint: 'Slow start, fast middle, slow end' },
  { value: 'backOut', label: 'Overshoot', hint: 'Goes a little past, then settles' },
  { value: 'bounceOut', label: 'Bounce', hint: 'Drops and bounces' },
  { value: 'elasticOut', label: 'Wobble', hint: 'Springs past and wobbles' },
]

const CUE_ICONS: Partial<Record<SequenceProperty, LucideIcon>> = { camera: Camera, sound: AudioLines, animation: Clapperboard, action: Bolt, wait: Hourglass, fade: SunDim }

const snapTime = (t: number, free: boolean) => tidyTime(free ? t : Math.round(t / SNAP) * SNAP)
const secs = (t: number) => `${Number(t.toFixed(2))} s`

/** A small picture of an ease curve, so people pick by look. */
function EaseIcon({ name, size = 18 }: { name: string; size?: number }) {
  const pad = 2
  const w = size - pad * 2
  const points: string[] = []
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    const v = easeAt(name, t)
    points.push(`${(pad + t * w).toFixed(2)} ${(size - pad - v * w * 0.7 - w * 0.15).toFixed(2)}`)
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      <rect x="0.5" y="0.5" width={size - 1} height={size - 1} rx="3" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <path d={`M${points.join(' L')}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function easeLabel(name: string | undefined): string {
  const canonical = easeNameOf(name ?? 'smooth') ?? 'smooth'
  return EASES.find((e) => e.value === canonical)?.label ?? canonical
}

interface Row {
  track: number
  name: string
  property: SequenceProperty
  /** The object it names is not in the scene. */
  missing: boolean
  target?: string
}

export function SequencePanel({ tabs }: { tabs?: ReactNode }) {
  useEffect(() => startSequencePreview(), [])
  const id = useSequenceView((s) => s.id)
  const holder = useSceneStore((s) => (id && s.doc ? (s.doc.entities.find((e) => e.id === id) ?? null) : null))
  const seq = useMemo(() => (holder ? sequenceOf(holder.components as Record<string, unknown>) : null), [holder])
  const close = () => useSequenceView.getState().close()
  const header = (
    <PanelHeader
      title="Sequence"
      tabs={tabs}
      actions={
        <>
          {holder ? <span className="mr-1 max-w-48 truncate text-xs text-fg-subtle">{holder.name}</span> : null}
          <IconButton label="Close the timeline" icon={X} onClick={close} />
        </>
      }
    />
  )
  if (!holder || !seq) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-panel" aria-label="Sequence">
        {header}
        <EmptyState
          icon={Clapperboard}
          title={holder ? 'This object’s sequence can’t be read' : 'This sequence is gone'}
          description={holder ? 'Its sequence has a mistake. Undo the last change, or ask the AI to fix it.' : 'Its object was removed from the scene (Undo brings it back).'}
          action={<Button size="sm" onClick={close}>Close</Button>}
        />
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-panel" aria-label="Sequence" data-testid="sequence-panel">
      {header}
      <Timeline id={holder.id} seq={seq} />
    </div>
  )
}

const Timeline = memo(function Timeline({ id, seq }: { id: string; seq: SequenceComponent }) {
  const time = useSequenceView((s) => s.time)
  const playing = useSequenceView((s) => s.playing)
  const selected = useSequenceView((s) => s.selected)
  const lookThrough = useSequenceView((s) => s.lookThrough)
  const pending = usePreviewInfo((s) => s.pending)
  const problems = usePreviewInfo((s) => s.problems)
  const gamePlaying = usePlayStore((s) => s.status !== 'stopped')
  const entities = useSceneStore((s) => s.doc?.entities)
  const mode = useSceneStore((s) => (s.doc?.mode === '2d' ? '2d' : '3d'))
  const selection = useSceneStore((s) => s.selection)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState(800)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setAvail(el.clientWidth))
    observer.observe(el)
    setAvail(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const length = sequenceLength(seq)
  const lastKey = Math.max(0, ...seq.tracks.flatMap((t) => t.keys.map((k) => k.time)))
  const span = Math.max(length, lastKey) + 0.25
  const pps = Math.max(24, Math.min(400, (avail - GUTTER - 24 - PAD) / span))
  const width = Math.ceil(span * pps) + PAD
  const xOf = (t: number) => PAD + t * pps
  const byId = useMemo(() => new Map((entities ?? []).map((e) => [e.id, e])), [entities])

  const rows: Row[] = useMemo(() => {
    const out: Row[] = seq.tracks.map((t, track) => {
      const target = trackTarget(t.target, id)
      const e = target ? byId.get(target) : undefined
      return { track, property: t.property, target, missing: !!target && !e, name: target ? (e?.name ?? target) : 'Sequence' }
    })
    // By object (in scene order), the sequence's own lanes first.
    const order = new Map((entities ?? []).map((e, i) => [e.id, i]))
    return out.sort((a, b) => (a.target ? (order.get(a.target) ?? 1e9) : -1) - (b.target ? (order.get(b.target) ?? 1e9) : -1) || SEQ_ORDER(a.property) - SEQ_ORDER(b.property))
  }, [seq, byId, entities, id])

  const sel = new Set(selected.map((r) => `${r.track}:${r.key}`))
  const select = (refs: KeyRef[]) => useSequenceView.getState().select(refs)
  const seek = (t: number) => {
    useSequenceView.getState().setPlaying(false)
    useSequenceView.getState().seek(Math.max(0, Math.min(span, t)))
  }
  const gridLeft = () => (scrollRef.current?.querySelector<HTMLElement>('[data-grid]')?.getBoundingClientRect().left ?? 0)
  const timeAt = (clientX: number) => Math.max(0, (clientX - gridLeft() - PAD) / pps)

  const scrub = (event: ReactPointerEvent) => {
    if (event.button !== 0) return
    const target = event.currentTarget as HTMLElement
    capturePointer(target, event.pointerId)
    seek(snapTime(timeAt(event.clientX), event.shiftKey))
    const move = (e: PointerEvent) => seek(snapTime(timeAt(e.clientX), e.shiftKey))
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const startKeyDrag = (event: ReactPointerEvent, ref: KeyRef) => {
    event.stopPropagation()
    if (event.button !== 0) return
    const key = `${ref.track}:${ref.key}`
    let current = selected.filter((r) => !!seq.tracks[r.track]?.keys[r.key])
    if (event.shiftKey || event.ctrlKey || event.metaKey) current = sel.has(key) ? current.filter((r) => `${r.track}:${r.key}` !== key) : [...current, ref]
    else if (!sel.has(key)) current = [ref]
    select(current)
    seek(seq.tracks[ref.track]!.keys[ref.key]!.time)
    if (!current.some((r) => `${r.track}:${r.key}` === key)) return
    const target = event.currentTarget as HTMLElement
    capturePointer(target, event.pointerId)
    const startX = event.clientX
    let drag: ReturnType<typeof beginKeyDrag> = null
    let refs = current
    const move = (e: PointerEvent) => {
      const raw = (e.clientX - startX) / pps
      const delta = e.shiftKey ? tidyTime(Math.abs(raw)) * Math.sign(raw) : Math.round(raw / SNAP) * SNAP
      if (!drag && delta === 0) return
      drag ??= beginKeyDrag(id, current)
      refs = drag?.move(delta) ?? refs
      const k = seq.tracks[ref.track]!.keys[ref.key]!
      useSequenceView.getState().seek(Math.max(0, k.time + delta))
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      if (drag) {
        drag.end()
        select(refs)
      }
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  /** Double-click on a track: a key there (a value track keys what it shows; a cue lane gets a cue to fill in). */
  const keyTrackAt = (row: Row, t: number) => {
    const at = snapTime(t, false)
    seek(at)
    const track = seq.tracks[row.track]!
    const fields = isValueProperty(track.property) ? valueFields(track, row.target ? byId.get(row.target) : undefined, at) : defaultCue(track.property)
    if (!fields) return
    let made = -1
    editSequence(id, `Key ${row.name} ${PROPERTY_INFO[track.property].label} at ${secs(at)}`, (s) => {
      const r = setKey(s, row.track, at, fields)
      made = r.key
      return r.seq
    })
    if (made >= 0) select([{ track: row.track, key: made }])
  }

  const deleteSelected = () => {
    const refs = selected.filter((r) => !!seq.tracks[r.track]?.keys[r.key])
    if (!refs.length) return
    editSequence(id, refs.length === 1 ? 'Delete a key' : `Delete ${refs.length} keys`, (s) => deleteKeys(s, refs))
    select([])
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return
    if (e.key === ' ') {
      e.preventDefault()
      togglePlay()
    } else if (e.key === 'k' || e.key === 'K') {
      e.preventDefault()
      keyNow()
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      deleteSelected()
    } else if (e.key === 'Home') {
      e.preventDefault()
      seek(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      seek(length)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      e.stopPropagation()
      const d = e.key === 'ArrowLeft' ? -SNAP : SNAP
      if (e.shiftKey && selected.length) {
        let refs = selected
        editSequence(id, selected.length === 1 ? 'Move a key' : `Move ${selected.length} keys`, (s) => {
          const r = moveKeys(s, selected, d)
          refs = r.refs
          return r.seq
        })
        select(refs)
      } else seek(snapTime(time + d, false))
    }
  }

  const single = selected.length === 1 && seq.tracks[selected[0]!.track]?.keys[selected[0]!.key] ? selected[0]! : null
  const ticks = tickTimes(span, pps)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar id={id} seq={seq} time={time} playing={playing} length={length} lookThrough={lookThrough} pending={pending.length > 0} selection={selection} entities={entities ?? []} mode={mode} />
      <Collapse open={gamePlaying}>
        <Strip tone="info">The game is playing: the view shows the game. Stop it to see the sequence here.</Strip>
      </Collapse>
      <Collapse open={pending.length > 0}>
        <Strip tone="accent">
          <span className="min-w-0 flex-1 truncate">
            {pending.slice(0, 3).map(pendingWords).join(', ')}
            {pending.length > 3 ? ` and ${pending.length - 3} more` : ''}: press Key to keep {pending.length === 1 ? 'it' : 'them'} at {secs(time)}.
          </span>
          <Button size="sm" variant="primary" icon={Diamond} onClick={keyNow}>Key</Button>
          <Tooltip content="Leave it there as its own place in the scene (no key)"><Button size="sm" variant="ghost" onClick={keepPending}>Keep as its place</Button></Tooltip>
          <Button size="sm" variant="ghost" onClick={putBackPending}>Put back</Button>
        </Strip>
      </Collapse>
      <Collapse open={problems.length > 0}>
        <Strip tone="warning">
          <TriangleAlert size={13} aria-hidden className="shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={problems.map((p) => p.message).join('\n')}>
            {problems[0]?.message}
            {problems.length > 1 ? ` (and ${problems.length - 1} more; the game skips them)` : ' (the game skips it)'}
          </span>
        </Strip>
      </Collapse>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={scrollRef}
            className="relative min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
            role="grid"
            aria-label="Keys: seconds across, tracks down"
            tabIndex={0}
            onKeyDown={onKeyDown}
            onContextMenu={(e) => {
              const el = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')
              if (!el) return
              const [track, key] = el.dataset.key!.split(':').map(Number) as [number, number]
              if (!sel.has(`${track}:${key}`)) select([{ track, key }])
            }}
          >
            <div className="relative" style={{ width: GUTTER + width + 24, minHeight: '100%' }}>
              {/* Ruler */}
              <div className="sticky top-0 z-20 flex h-6 border-b border-line bg-panel">
                <div className="sticky left-0 z-10 flex w-[184px] shrink-0 items-center border-r border-line bg-panel px-2 text-2xs text-fg-subtle tabular">
                  {secs(time)} of {secs(length)}
                </div>
                <div data-grid className="relative cursor-ew-resize select-none" style={{ width }} onPointerDown={scrub} aria-label="Time: click or drag to move the playhead">
                  {ticks.map((t) => (
                    <span key={t} className="absolute top-0 bottom-0 border-l border-line pl-1 text-2xs text-fg-subtle tabular" style={{ left: xOf(t) }}>
                      {Number(t.toFixed(2))}
                    </span>
                  ))}
                  <div className="absolute inset-y-0 bg-fg/5" style={{ left: xOf(length), right: 0 }} title="After the end" />
                </div>
              </div>
              {rows.length === 0 ? (
                <div className="sticky left-0 flex max-w-xl flex-col gap-1 p-4 text-sm text-fg-muted">
                  <p>No tracks yet.</p>
                  <p className="text-xs text-fg-subtle">Select an object, move or turn it in the view and press Key: the sequence goes from where it is to there. Add a camera, sounds or actions with + Track.</p>
                </div>
              ) : null}
              {rows.map((row) => (
                <TrackRow
                  key={row.track}
                  row={row}
                  track={seq.tracks[row.track]!}
                  width={width}
                  xOf={xOf}
                  isSelected={(k) => sel.has(`${row.track}:${k}`)}
                  selectedObject={!!row.target && selection.includes(row.target)}
                  onKeyDown={(e, k) => startKeyDrag(e, { track: row.track, key: k })}
                  onBackground={(e) => {
                    if (!e.shiftKey) select([])
                    scrub(e)
                  }}
                  onDouble={(e) => keyTrackAt(row, timeAt(e.clientX))}
                  onRemove={() => editSequence(id, `Remove ${row.name} ${PROPERTY_INFO[row.property].label} track`, (s) => removeTrack(s, row.track))}
                />
              ))}
              {/* Playhead */}
              <div aria-hidden className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-accent" style={{ left: GUTTER + xOf(time) }} />
            </div>
          </div>
        </ContextMenuTrigger>
        <KeyMenu id={id} seq={seq} selected={selected} onDelete={deleteSelected} />
      </ContextMenu>
      <Collapse open={single !== null}>{single ? <KeyDetails id={id} seq={seq} refKey={single} byId={byId} /> : null}</Collapse>
    </div>
  )
})

const SEQ_ORDER = (p: SequenceProperty) => (['camera', 'fade', 'action', 'wait', 'sound', 'position', 'rotation', 'scale', 'visible', 'color', 'opacity', 'dissolve', 'light.intensity', 'light.color', 'animation'] as const).indexOf(p as never)

/** Ruler marks: every 0.1, 0.25, 0.5, 1, 2, 5 or 10 s, whatever keeps them about 60 px apart. */
function tickTimes(span: number, pps: number): number[] {
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60].find((s) => s * pps >= 56) ?? 60
  const out: number[] = []
  for (let t = 0; t <= span + 1e-6; t += step) out.push(Math.round(t * 1000) / 1000)
  return out
}

function Strip({ tone, children }: { tone: 'accent' | 'warning' | 'info'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex h-8 shrink-0 items-center gap-2 border-b border-line px-3 text-xs',
        tone === 'accent' ? 'bg-accent-soft text-fg' : tone === 'warning' ? 'bg-warning/10 text-warning' : 'bg-raised text-fg-muted',
      )}
      role={tone === 'warning' ? 'alert' : 'status'}
    >
      {children}
    </div>
  )
}

function Toolbar({ id, seq, time, playing, length, lookThrough, pending, selection, entities, mode }: { id: string; seq: SequenceComponent; time: number; playing: boolean; length: number; lookThrough: boolean; pending: boolean; selection: readonly string[]; entities: readonly Entity[]; mode: '2d' | '3d' }) {
  const hasCamera = seq.tracks.some((t) => t.property === 'camera')
  const picked = selection.filter((s) => s !== id).map((s) => entities.find((e) => e.id === s)).filter((e): e is Entity => !!e)
  const object = picked.length === 1 ? picked[0]! : null
  const addTrack = (target: string | undefined, property: SequenceProperty) => {
    const name = target ? (entities.find((e) => e.id === target)?.name ?? target) : 'Sequence'
    editSequence(id, `Add ${name} ${PROPERTY_INFO[property].label} track`, (s) => {
      const made = ensureTrack(s, target === id ? 'self' : target, property)
      return made.seq === s ? null : made.seq
    })
  }
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2" role="toolbar" aria-label="Sequence">
      <IconButton label="Back to the start" shortcut="Home" icon={SkipBack} onClick={() => useSequenceView.getState().seek(0)} />
      <IconButton label={playing ? 'Pause' : 'Play'} shortcut="Space" icon={playing ? Pause : Play} pressed={playing} onClick={togglePlay} data-testid="sequence-play" />
      <span className="w-24 shrink-0 text-center text-xs whitespace-nowrap text-fg-muted tabular" aria-live="off">
        {time.toFixed(2)} / {length.toFixed(2)} s
      </span>
      <span aria-hidden className="mx-1 h-4 w-px bg-line" />
      <span className="shrink-0 pl-1 text-xs text-fg-subtle">Length</span>
      <Tooltip content="How long it plays">
        <div className="w-20 shrink-0">
          <NumberField value={length} min={0.1} max={600} step={0.1} precision={2} unit=" s" aria-label="Length in seconds" onCommit={(v) => editSequence(id, `Length ${secs(v)}`, (s) => setLength(s, v))} onScrubEnd={(v) => editSequence(id, `Length ${secs(v)}`, (s) => setLength(s, v))} />
        </div>
      </Tooltip>
      <IconButton
        label={seq.loop ? 'Loops (click: plays once)' : 'Plays once (click: loops)'}
        icon={Repeat}
        pressed={seq.loop === true}
        onClick={() => editSequence(id, seq.loop ? 'Play once' : 'Loop', (s) => setLoop(s, !s.loop))}
      />
      <span aria-hidden className="mx-1 h-4 w-px bg-line" />
      <Tooltip content="Keep what you moved or changed in the view as keys at the playhead (or key the selected objects as they show)" shortcut="K">
        <Button size="sm" variant={pending ? 'primary' : 'secondary'} icon={Diamond} onClick={keyNow} data-testid="sequence-key">
          Key
        </Button>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" icon={Plus}>
            Track
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {object ? (
            <>
              <DropdownMenuLabel>{object.name}</DropdownMenuLabel>
              {keyableProperties(object, mode).map((p) => (
                <DropdownMenuItem key={p} icon={CUE_ICONS[p] ?? Diamond} onSelect={() => addTrack(object.id, p)}>
                  {PROPERTY_INFO[p].label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          ) : (
            <DropdownMenuLabel className="max-w-64 whitespace-normal">Select an object for its own tracks (move, turn, color, light…)</DropdownMenuLabel>
          )}
          <DropdownMenuLabel>The sequence</DropdownMenuLabel>
          {(['camera', 'fade', 'sound', 'action', 'wait'] as const).map((p) => (
            <DropdownMenuItem key={p} icon={CUE_ICONS[p] ?? Diamond} onSelect={() => addTrack(undefined, p)}>
              {p === 'sound' ? 'Sounds (heard everywhere)' : PROPERTY_INFO[p].label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {hasCamera ? (
        <IconButton
          label={lookThrough ? 'Looking through the sequence’s camera (click: your own view)' : 'Look through the sequence’s camera'}
          icon={Video}
          pressed={lookThrough}
          onClick={() => useSequenceView.getState().setLookThrough(!lookThrough)}
        />
      ) : null}
    </div>
  )
}

const TrackRow = memo(function TrackRow({
  row,
  track,
  width,
  xOf,
  isSelected,
  selectedObject,
  onKeyDown,
  onBackground,
  onDouble,
  onRemove,
}: {
  row: Row
  track: SequenceTrack
  width: number
  xOf(t: number): number
  isSelected(k: number): boolean
  selectedObject: boolean
  onKeyDown(e: ReactPointerEvent, k: number): void
  onBackground(e: ReactPointerEvent): void
  onDouble(e: React.MouseEvent): void
  onRemove(): void
}) {
  const info = PROPERTY_INFO[row.property]
  const cue = !isValueProperty(row.property)
  const Icon = CUE_ICONS[row.property]
  const title = `${row.target ? `${row.name} ` : ''}${info.label}`
  return (
    <div className="group/row flex border-b border-line/50" style={{ height: ROW_H }} role="row" aria-label={title}>
      <div className={cn('sticky left-0 z-10 flex w-[184px] shrink-0 items-center gap-1 border-r border-line px-2 text-xs', selectedObject ? 'bg-accent-soft' : 'bg-panel')} role="rowheader">
        {row.missing ? (
          <Tooltip content={`There is no object “${row.target}” in this scene: the game skips this track.`}>
            <span className="flex min-w-0 items-center gap-1 text-warning">
              <TriangleAlert size={12} aria-hidden className="shrink-0" />
              <span className="truncate">Missing “{row.target}”</span>
            </span>
          </Tooltip>
        ) : row.target ? (
          <span className={cn('truncate', selectedObject ? 'text-fg' : 'text-fg-muted')}>{row.name}</span>
        ) : Icon ? (
          <Icon size={12} aria-hidden className="shrink-0 text-fg-subtle" />
        ) : null}
        <span className="shrink-0 truncate text-fg-subtle">{row.target ? `· ${info.label}` : info.label}</span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label={`Remove the ${title} track`}
          className="flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-faint opacity-0 group-hover/row:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
          onClick={onRemove}
        >
          <Trash2 size={11} strokeWidth={2} />
        </button>
      </div>
      <div className={cn('relative', row.missing && 'opacity-50')} style={{ width }} onPointerDown={(e) => e.button === 0 && onBackground(e)} onDoubleClick={onDouble}>
        {!cue
          ? track.keys.slice(0, -1).map((k, i) => (
              <div key={`span-${i}`} aria-hidden className="absolute top-1/2 h-px -translate-y-1/2 bg-fg-faint" style={{ left: xOf(k.time), width: xOf(track.keys[i + 1]!.time) - xOf(k.time) }} />
            ))
          : null}
        {track.keys.map((k, i) => {
          const sel = isSelected(i)
          return (
            <span
              key={i}
              data-key={`${row.track}:${i}`}
              role="gridcell"
              aria-selected={sel}
              aria-label={`${title} key at ${secs(k.time)}${cueWords(track, k)}`}
              title={`${secs(k.time)}${cueWords(track, k)}${!cue && row.property !== 'visible' ? ` · arrives ${easeLabel(k.ease).toLowerCase()}` : ''}`}
              className={cn(
                'absolute top-1/2 z-[1] size-[9px] -translate-x-1/2 -translate-y-1/2 border transition-colors duration-75',
                cue ? 'rounded-full' : 'rotate-45 rounded-[2px]',
                sel ? 'border-accent-hover bg-accent' : 'border-fg-muted bg-fg-muted hover:border-fg hover:bg-fg',
              )}
              style={{ left: xOf(k.time) }}
              onPointerDown={(e) => onKeyDown(e, i)}
            />
          )
        })}
      </div>
    </div>
  )
})

function cueWords(track: SequenceTrack, k: SequenceKey): string {
  switch (track.property) {
    case 'sound':
      return k.sound ? `: ${k.sound.replace(/^builtin:/, '')}` : ''
    case 'animation':
      return k.clip ? `: plays “${k.clip}”` : ''
    case 'camera':
      return `: ${[k.camera ? (k.camera === 'game' ? 'back to the game camera' : `cut to ${k.camera}`) : '', k.follow ? `along ${k.follow}` : '', k.lookAt ? `looking at ${k.lookAt}` : ''].filter(Boolean).join(', ')}`
    case 'action':
      return k.do ? `: ${k.do}${k.target ? ` ${k.target}` : ''}` : k.event ? `: event “${k.event}”` : ''
    case 'wait':
      return k.press ? `: until “${k.press}” is pressed` : k.event ? `: until “${k.event}”` : ''
    default:
      return ''
  }
}

function KeyMenu({ id, seq, selected, onDelete }: { id: string; seq: SequenceComponent; selected: KeyRef[]; onDelete(): void }) {
  const refs = selected.filter((r) => !!seq.tracks[r.track]?.keys[r.key])
  const easeable = refs.filter((r) => isValueProperty(seq.tracks[r.track]!.property) && seq.tracks[r.track]!.property !== 'visible')
  const current = easeable.length ? (easeNameOf(seq.tracks[easeable[0]!.track]!.keys[easeable[0]!.key]!.ease ?? 'smooth') ?? 'smooth') : null
  return (
    <ContextMenuContent className="min-w-56">
      <ContextMenuLabel>{refs.length ? `${refs.length === 1 ? '1 key' : `${refs.length} keys`} selected` : 'No key selected'}</ContextMenuLabel>
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={!easeable.length}>How it gets here</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-64">
          {EASES.map((e) => (
            <ContextMenuItem key={e.value} onSelect={() => editSequence(id, `Ease: ${e.label.toLowerCase()}`, (s) => setKeyFields(s, easeable, { ease: e.value === 'smooth' ? undefined : e.value }))}>
              <span className={cn('flex items-center gap-2.5', current === e.value ? 'text-accent-hover' : '')}>
                <EaseIcon name={e.value} />
                <span className="flex flex-col">
                  <span>{e.label}</span>
                  <span className="text-2xs text-fg-subtle">{e.hint}</span>
                </span>
              </span>
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuItem icon={Trash2} danger disabled={!refs.length} onSelect={onDelete}>
        Delete {refs.length === 1 ? 'key' : 'keys'}
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

/** A value track's key fields at `t`: what it shows there (from the object as it is in the scene). */
function valueFields(track: SequenceTrack, e: Entity | undefined, t: number): Partial<SequenceKey> | null {
  if (track.property === 'fade') {
    const v = valueAt(track, t, 0)
    return { value: typeof v === 'number' ? v : 0 }
  }
  if (!e) return null
  const base = entityValue(e, track.property)
  if (base === undefined) return null
  const v = valueAt(track, t, base)
  return v === null ? null : { value: keyValue(v) }
}

/** A new cue key's starting fields (changed right after in the key's details). */
function defaultCue(property: SequenceProperty): Partial<SequenceKey> | null {
  switch (property) {
    case 'sound':
      return { sound: 'builtin:switch' }
    case 'animation':
      return { clip: 'idle' }
    case 'camera':
      return { camera: 'game' }
    case 'action':
      return { do: 'message', value: 'Hello' }
    case 'wait':
      return { press: 'interact' }
    default:
      return null
  }
}

/** The selected key's settings, in a row under the timeline. */
function KeyDetails({ id, seq, refKey, byId }: { id: string; seq: SequenceComponent; refKey: KeyRef; byId: ReadonlyMap<string, Entity> }) {
  const track = seq.tracks[refKey.track]!
  const key = track.keys[refKey.key]!
  const info = PROPERTY_INFO[track.property]
  const behaviors = usePlayStore((s) => s.behaviors)
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const set = (label: string, fields: Partial<Omit<SequenceKey, 'time'>>) => editSequence(id, label, (s) => setKeyFields(s, [refKey], fields))
  const setTime = (t: number) => {
    let refs: KeyRef[] = [refKey]
    editSequence(id, `Move a key to ${secs(t)}`, (s) => {
      const r = moveKeys(s, [refKey], tidyTime(t) - key.time)
      refs = r.refs
      return r.seq
    })
    useSequenceView.getState().select(refs)
    useSequenceView.getState().seek(tidyTime(t))
  }
  const target = trackTarget(track.target, id)
  const e = target ? byId.get(target) : undefined
  const field = (label: string, control: ReactNode, w = 'w-40') => (
    <label className="flex shrink-0 items-center gap-1.5">
      <span className="text-xs text-fg-subtle">{label}</span>
      <div className={cn('flex min-w-0', w)}>{control}</div>
    </label>
  )
  const value = fullValue(track, key.value, e ? entityValue(e, track.property) : undefined)
  let body: ReactNode = null
  switch (info.kind) {
    case 'vec3': {
      const unit = track.property === 'rotation' ? '°' : undefined
      body = field(info.label, <VectorField size="sm" value={value as Vec3} axes={flat ? (track.property === 'rotation' ? [2] : [0, 1]) : [0, 1, 2]} step={track.property === 'rotation' ? 1 : 0.05} unit={unit} aria-label={info.label} onCommit={(v) => set(`Change a key`, { value: keyValue(v as FullValue) })} onScrubEnd={(v) => set(`Change a key`, { value: keyValue(v as FullValue) })} />, 'w-64')
      break
    }
    case 'number':
      body = field(info.label, <NumberField value={value as number} min={info.min} max={info.max} step={0.05} aria-label={info.label} onCommit={(v) => set('Change a key', { value: v })} onScrubEnd={(v) => set('Change a key', { value: v })} />, 'w-24')
      break
    case 'color':
      body = field(info.label, <ColorField value={value as string} onCommit={(v) => set('Change a key', { value: v })} onChangeEnd={(v) => set('Change a key', { value: v })} />, 'w-32')
      break
    case 'bool':
      body = <Checkbox checked={value === true} label="Shown" onCheckedChange={(v) => set(v ? 'Show' : 'Hide', { value: v === true })} />
      break
    default:
      body = <CueFields track={track} k={key} set={set} behaviors={behaviors} byId={byId} />
  }
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 overflow-x-auto border-t border-line px-3" role="group" aria-label="Key">
      <span className="shrink-0 text-xs font-medium text-fg-muted">{e ? `${e.name} · ` : ''}{info.label}</span>
      {field('At', <NumberField value={key.time} min={0} max={600} step={SNAP} precision={3} unit=" s" aria-label="Time in seconds" onCommit={setTime} onScrubEnd={setTime} />, 'w-24')}
      {body}
      {track.property === 'fade' ? <CoverFields id={id} index={refKey.track} track={track} /> : null}
      {isValueProperty(track.property) && track.property !== 'visible' ? (
        field(
          'Gets here',
          <Select
            size="sm"
            value={easeNameOf(key.ease ?? 'smooth') ?? 'smooth'}
            options={[...EASES.map((x) => ({ value: x.value, label: x.label })), ...(EASES.some((x) => x.value === (easeNameOf(key.ease ?? 'smooth') ?? 'smooth')) ? [] : [{ value: easeNameOf(key.ease ?? '')!, label: easeNameOf(key.ease ?? '')! }])]}
            onValueChange={(v) => set(`Ease: ${easeLabel(v).toLowerCase()}`, { ease: v === 'smooth' ? undefined : v })}
            aria-label="How it gets here"
          />,
          'w-36',
        )
      ) : null}
    </div>
  )
}

/** The screen fade track's color and how it covers (as a scene transition does: dissolve, iris, wipe...). */
function CoverFields({ id, index, track }: { id: string; index: number; track: SequenceTrack }) {
  const setTrack = (label: string, fields: { color?: string; style?: string }) =>
    editSequence(id, label, (s) => ({
      ...s,
      tracks: s.tracks.map((t, i) => {
        if (i !== index) return t
        const next: SequenceTrack = { ...t, ...fields }
        if (!next.color || next.color.toLowerCase() === '#000000') delete next.color
        if (!next.style || next.style === 'fade') delete next.style
        return next
      }),
    }))
  const [choosing, setChoosing] = useState(false)
  // A picture of the project's own (its dark parts are covered first), or one the game's code draws, by name.
  const own = track.style && !isTransitionKind(track.style) ? track.style : null
  return (
    <>
      <label className="flex shrink-0 items-center gap-1.5">
        <span className="text-xs text-fg-subtle">Color</span>
        <div className="flex w-32 min-w-0">
          <ColorField value={track.color ?? '#000000'} aria-label="Cover color" onCommit={(v) => setTrack('Change the cover color', { color: v })} onChangeEnd={(v) => setTrack('Change the cover color', { color: v })} />
        </div>
      </label>
      <label className="flex shrink-0 items-center gap-1.5">
        <span className="text-xs text-fg-subtle">Covers as</span>
        <div className="flex w-32 min-w-0">
          <Popover open={choosing} onOpenChange={setChoosing}>
            <PopoverAnchor asChild>
              <div className="flex min-w-0 flex-1">
                <Select
                  size="sm"
                  value={track.style ?? 'fade'}
                  options={[
                    ...TRANSITION_KINDS.map((k) => ({ value: k as string, label: TRANSITION_INFO[k].label })),
                    ...(own ? [{ value: own, label: own.slice(own.lastIndexOf('/') + 1) }] : []),
                    { value: 'picture', label: 'My picture…' },
                  ]}
                  onValueChange={(v) => (v === 'picture' ? setChoosing(true) : setTrack(`Cover as ${isTransitionKind(v) ? TRANSITION_INFO[v].label.toLowerCase() : v}`, { style: v }))}
                  aria-label="How the screen is covered"
                />
              </div>
            </PopoverAnchor>
            <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
              {choosing ? (
                <ImagePicker
                  value={isTransitionPicture(own) ? own : null}
                  sheets={false}
                  aria-label="Pictures that cover the screen"
                  onPick={(path) => {
                    setChoosing(false)
                    if (path) setTrack('Cover with my picture', { style: path })
                  }}
                />
              ) : null}
            </PopoverContent>
          </Popover>
        </div>
      </label>
    </>
  )
}

const hasComponent = (key: string) => (e: Entity) => !!(e.components as Record<string, unknown>)[key]

function CueFields({ track, k, set, behaviors, byId }: { track: SequenceTrack; k: SequenceKey; set(label: string, fields: Partial<Omit<SequenceKey, 'time'>>): void; behaviors: readonly { name: string; actions?: readonly { name: string; label?: string }[] }[]; byId: ReadonlyMap<string, Entity> }) {
  const field = (label: string, control: ReactNode, w = 'w-44') => (
    <label className="flex shrink-0 items-center gap-1.5">
      <span className="text-xs text-fg-subtle">{label}</span>
      <div className={cn('flex min-w-0', w)}>{control}</div>
    </label>
  )
  switch (track.property) {
    case 'sound':
      return (
        <>
          {field('Sound', <SoundParamPicker value={k.sound ?? ''} mixed={false} aria-label="Sound" onChange={(v) => v && set('Change a sound', { sound: v })} />, 'w-52')}
          {field('Volume', <NumberField value={k.volume ?? 1} min={0} max={4} step={0.05} aria-label="Volume" onCommit={(v) => set('Change a volume', { volume: v === 1 ? undefined : v })} />, 'w-20')}
        </>
      )
    case 'animation':
      return (
        <>
          {field('Plays', <Input size="sm" defaultValue={k.clip ?? ''} key={k.clip} aria-label="Animation name" onBlur={(e) => e.currentTarget.value.trim() && e.currentTarget.value !== k.clip && set('Change an animation', { clip: e.currentTarget.value.trim() })} />, 'w-36')}
          <Checkbox checked={k.loop === true} label="Repeats" onCheckedChange={(v) => set(v ? 'Repeat' : 'Play once', { loop: v === true ? true : undefined })} />
        </>
      )
    case 'camera': {
      const cameraValue = k.camera === undefined ? 'keep' : k.camera === 'game' ? 'game' : 'object'
      return (
        <>
          {field(
            'View',
            <Select
              size="sm"
              value={cameraValue === 'object' ? `id:${k.camera}` : cameraValue}
              aria-label="View from"
              options={[
                { value: 'keep', label: 'As it is' },
                { value: 'game', label: 'The game’s camera' },
                ...[...byId.values()].filter(hasComponent('camera')).map((e) => ({ value: `id:${e.id}`, label: e.name })),
              ]}
              onValueChange={(v) => set('Change the camera', { camera: v === 'keep' ? undefined : v === 'game' ? 'game' : v.slice(3) })}
            />,
          )}
          {field('Along', <EntityPicker value={k.follow ?? null} noneLabel="No path" filter={(e) => !!(e.components as Record<string, unknown>).path} aria-label="Travels along" onChange={(v) => set('Change the camera path', { follow: v ?? undefined })} />)}
          {k.follow ? field('For', <NumberField value={k.seconds ?? 0} min={0} max={600} step={0.1} unit=" s" aria-label="Seconds along the path (0: until the next key)" onCommit={(v) => set('Change the camera move', { seconds: v > 0 ? v : undefined })} />, 'w-20') : null}
          {field('Looks at', <EntityPicker value={k.lookAt ?? null} noneLabel="Nothing" aria-label="Looks at" onChange={(v) => set('Change what the camera looks at', { lookAt: v ?? undefined })} />)}
        </>
      )
    }
    case 'action': {
      const isEvent = k.do === undefined
      const target = k.target ? byId.get(k.target) : undefined
      const names = target ? Object.keys(((target.components as Record<string, unknown>).behaviors as Record<string, unknown>) ?? {}) : []
      const actions = [
        ...names.flatMap((n) => behaviors.find((b) => b.name === n)?.actions ?? []).map((a) => ({ value: a.name, label: a.label ?? a.name })),
        // With an object: its behaviors' actions and turning it on or off; the game's own actions always.
        ...GAME_ACTIONS.filter((a) => !('target' in a) || !!target).map((a) => ({ value: a.name as string, label: a.label as string })),
      ].filter((a, i, all) => all.findIndex((x) => x.value === a.value) === i)
      if (k.do && !actions.some((a) => a.value === k.do)) actions.unshift({ value: k.do, label: k.do })
      return (
        <>
          <SegmentedControl
            size="sm"
            value={isEvent ? 'event' : 'action'}
            aria-label="Kind"
            options={[
              { value: 'action', label: 'Does', tooltip: 'Something happens, as a link does it (open a gate, a message, a scene…)' },
              { value: 'event', label: 'Says', tooltip: 'A named moment game code can hear (game.events.on)' },
            ]}
            onValueChange={(v) => (v === 'event' ? set('Make it an event', { do: undefined, target: undefined, value: undefined, event: k.event ?? 'cue' }) : set('Make it an action', { event: undefined, do: k.do ?? 'message', value: k.value ?? 'Hello' }))}
          />
          {isEvent ? (
            field('Name', <Input size="sm" defaultValue={k.event ?? ''} key={k.event} aria-label="Event name" onBlur={(e) => e.currentTarget.value.trim() && e.currentTarget.value !== k.event && set('Rename an event', { event: e.currentTarget.value.trim() })} />, 'w-32')
          ) : (
            <>
              {field('On', <EntityPicker value={k.target ?? null} noneLabel="The game" aria-label="Acts on" onChange={(v) => set('Change what it acts on', { target: v ?? undefined })} />)}
              {field('Does', <Select size="sm" value={k.do!} options={actions} aria-label="Does" onValueChange={(v) => set('Change an action', { do: v })} />, 'w-40')}
              {field('Value', <Input size="sm" defaultValue={k.value === undefined ? '' : String(k.value)} key={String(k.value)} aria-label="Value" onBlur={(e) => e.currentTarget.value !== String(k.value ?? '') && set('Change a value', { value: e.currentTarget.value === '' ? undefined : e.currentTarget.value })} />, 'w-40')}
            </>
          )}
        </>
      )
    }
    case 'wait': {
      const byEvent = k.press === undefined
      return (
        <>
          <SegmentedControl
            size="sm"
            value={byEvent ? 'event' : 'press'}
            aria-label="Waits for"
            options={[
              { value: 'press', label: 'A button' },
              { value: 'event', label: 'An event' },
            ]}
            onValueChange={(v) => (v === 'event' ? set('Wait for an event', { press: undefined, event: k.event ?? 'done' }) : set('Wait for a button', { event: undefined, press: k.press ?? 'interact' }))}
          />
          {byEvent
            ? field('Event', <Input size="sm" defaultValue={k.event ?? ''} key={k.event} aria-label="Event it waits for" onBlur={(e) => e.currentTarget.value.trim() && e.currentTarget.value !== k.event && set('Change what it waits for', { event: e.currentTarget.value.trim() })} />, 'w-32')
            : field('Button', <ActionPicker value={k.press ?? ''} kind="button" aria-label="Button it waits for" onChange={(v) => v && set('Change what it waits for', { press: v })} />)}
        </>
      )
    }
    default:
      return null
  }
}

