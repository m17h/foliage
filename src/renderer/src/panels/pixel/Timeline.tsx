/**
 * Layers and frames under the canvas, like dedicated pixel editors: one row
 * per layer (top layer first) and one column per frame, so drawn, empty and
 * linked cels are visible at a glance. Animations show as named bars over
 * their frames. Playback runs at the real frame durations. Kept compact:
 * a single layer and a few frames take one short row.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  Check,
  Code,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Ghost,
  Lock,
  LockOpen,
  Merge,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  Trash2,
  WandSparkles,
  Clapperboard,
  Compass,
  Move,
} from 'lucide-react'
import type { PixelAnimation, PixelLayer } from '@shared/pixel/format'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  InlineText,
  Input,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { handOff as draftAgentRequest } from './handoff'
import { file as pixelFile, setPixelView } from '@/store/pixel'
import { activeLayerId, setFrame, userApply } from './actions'
import { addFrame, addLayer, deleteFrames, moveFrames, stepFrame } from './edit-commands'
import { currentTarget, useDocField, useDocUi, usePixelView } from './hooks'
import { askAboutText, quickRequestText, requestScope } from './requests'
import { useStudio } from './studio-store'
import { openAnimate } from './AnimateDialog'
import { addDirections } from './edit-commands'
import { ANIMATION_TONES, animationAt, celStates, frameAtTime, framesPhrase, freeAnimationName, playOrder, selectFrames, type CelState } from './timeline-model'
import { approvedFrames } from '@shared/pixel/protect'
import { approveAnimation, approveFrames, unapproveFrame } from './approval'

const CELL = 22
const LAYER_COLUMN = 208

export function Timeline({ path }: { path: string }) {
  const layers = useDocField(path, (d) => d.layers) ?? []
  const frames = useDocField(path, (d) => d.frames) ?? []
  const animations = useDocField(path, (d) => d.animations) ?? []
  const scripts = useDocField(path, (d) => d.scripts) ?? []
  const view = usePixelView(path)
  const ui = useDocUi(path)
  const patchDoc = useStudio((s) => s.patchDoc)
  const onion = useStudio((s) => s.view.onion)
  const patchView = useStudio((s) => s.patchView)
  const doc = pixelFile(path)?.doc
  const frame = Math.min(view.frame, Math.max(0, frames.length - 1))
  const activeLayer = doc ? activeLayerId(path, doc) : null
  const selected = ui.frames.length && ui.frames.includes(frame) ? ui.frames : [frame]
  const anchor = useRef<number | null>(null)

  // Cel states as a short string ("d.l|e.d"): the grid re-renders only when a cel becomes empty, drawn or linked, never per stroke.
  const signature = useDocField(path, (d) => d.layers.map((l) => celStates(d, l.id).map((st) => st[0]).join('')).join('|')) ?? ''
  const states = useMemo(() => {
    const out = new Map<string, CelState[]>()
    const names: Record<string, CelState> = { e: 'empty', d: 'drawn', l: 'linked' }
    signature.split('|').forEach((row, i) => {
      const layer = layers[i]
      if (layer) out.set(layer.id, [...row].map((c) => names[c]!))
    })
    return out
  }, [signature, layers])

  // --- playback ------------------------------------------------------------------------------
  const playing = ui.playing
  const playAnimation = ui.animation ? animations.find((a) => a.name === ui.animation) ?? null : null
  useEffect(() => {
    if (!playing) return
    const d = pixelFile(path)?.doc
    if (!d) return
    const anim = playAnimation
    const range = selected.length > 1 ? selected : null
    const order = anim ? playOrder(anim.from, anim.to, anim.direction) : range ?? d.frames.map((_, i) => i)
    const loop = anim ? anim.loop : true
    const durations = d.frames.map((f) => f.duration)
    const start = performance.now() - (order.indexOf(frame) >= 0 ? durations.slice(0, frame).reduce((s, x, i) => (order.includes(i) ? s + x : s), 0) : 0)
    let raf = 0
    const tick = () => {
      const { frame: f, done } = frameAtTime(durations, order, performance.now() - start, loop)
      setFrame(path, f)
      if (done) patchDoc(path, { playing: false })
      else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, playAnimation, path, frames])

  const pickFrame = (f: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const how = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace'
    const next = selectFrames(selected, f, how, anchor.current)
    if (how === 'replace') anchor.current = f
    const target = next.includes(f) ? f : (next[next.length - 1] ?? f)
    patchDoc(path, { frames: next, playing: false })
    setFrame(path, target)
  }

  const current = frames[frame]
  const durationOf = current?.duration ?? 100
  const setDuration = (ms: number) => userApply(path, [{ op: 'setDuration', frames: selected, duration: Math.round(ms) }], selected.length > 1 ? 'Frame durations' : 'Frame duration')

  const rows = [...layers].reverse()
  const scriptOf = (layer: PixelLayer) => scripts.find((s) => s.layers.includes(layer.id)) ?? null
  const anim = animationAt(animations, frame)
  // Approved frames (on their own or in an approved animation): Claude can't change them.
  const approved = useMemo(() => approvedFrames({ frames, animations }), [frames, animations])

  return (
    <section aria-label="Layers and frames" className="flex shrink-0 flex-col border-t border-line bg-panel" style={{ height: Math.min(188, 36 + (animations.length ? 36 : 24) + Math.max(2, rows.length) * 28 + 12) }}>
      <div className="flex h-9 shrink-0 items-center gap-1 overflow-hidden border-b border-line px-2" role="toolbar" aria-label="Playback and frames">
        <IconButton
          label={playing ? 'Pause' : playAnimation ? `Play “${playAnimation.name}”` : selected.length > 1 ? `Play ${framesPhrase(selected)}` : 'Play all frames'}
          shortcut="Enter"
          icon={playing ? Pause : Play}
          pressed={playing}
          disabled={frames.length < 2}
          onClick={() => patchDoc(path, { playing: !playing })}
        />
        <IconButton label="Previous frame" shortcut="," icon={SkipBack} disabled={frames.length < 2} onClick={() => stepFrame(path, -1)} />
        <IconButton label="Next frame" shortcut="." icon={SkipForward} disabled={frames.length < 2} onClick={() => stepFrame(path, 1)} />
        <span className="ml-1 shrink-0 text-xs text-fg-muted tabular">
          Frame {frame}
          <span className="text-fg-subtle"> of {frames.length}</span>
          {anim ? <span className="text-fg-subtle"> · {anim.name}</span> : null}
        </span>
        <Tooltip content={selected.length > 1 ? `How long ${framesPhrase(selected)} show` : 'How long this frame shows'}>
          <span className="ml-1 w-[84px] shrink-0">
            <NumberField value={durationOf} min={10} max={60000} step={10} precision={0} unit=" ms" aria-label="Frame duration" onCommit={setDuration} onScrubEnd={setDuration} />
          </span>
        </Tooltip>
        <IconButton label="Onion skin: see the frames before and after" shortcut="O" icon={Ghost} pressed={onion} onClick={() => patchView({ onion: !onion })} />
        <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
        <IconButton label="New empty frame" shortcut="Alt+N" icon={Plus} onClick={() => addFrame(path, false)} />
        <IconButton label="Duplicate frame" shortcut="Alt+D" icon={CopyPlus} onClick={() => addFrame(path, true)} />
        <IconButton label="Move frame left" icon={ArrowLeft} disabled={Math.min(...selected) === 0} onClick={() => moveFrames(path, -1)} />
        <IconButton label="Move frame right" icon={ArrowRight} disabled={Math.max(...selected) >= frames.length - 1} onClick={() => moveFrames(path, 1)} />
        <IconButton label={selected.length > 1 ? 'Delete the selected frames' : 'Delete frame'} icon={Trash2} disabled={frames.length < 2} onClick={() => deleteFrames(path)} />
        <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
        <NewAnimation path={path} selected={selected} animations={animations} />
        <ApproveButton path={path} selected={selected} animation={playAnimation} approved={approved} />
        <span className="flex-1" />
        <DropdownMenu>
          <Tooltip content="Make an animation: move parts, or ask the AI">
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" icon={Clapperboard} aria-label="Animate">
                <span className="hidden @min-[960px]:inline">Animate…</span>
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-64">
            <DropdownMenuItem icon={Move} onSelect={() => openAnimate(path)}>
              Move parts (bob, sway, hop…)
            </DropdownMenuItem>
            <DropdownMenuItem icon={WandSparkles} onSelect={() => askAi(path, 'animate')}>
              Ask the AI to animate this…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" role="grid" aria-label="Cels: layers by frames" aria-rowcount={rows.length + 1} aria-colcount={frames.length + 1}>
        <div className="relative" style={{ width: LAYER_COLUMN + frames.length * CELL + 16 }}>
          {/* Frame numbers and animation tags */}
          <div className="sticky top-0 z-20 flex bg-panel" role="row">
            <div className="sticky left-0 z-30 flex shrink-0 items-end gap-1 border-r border-line bg-panel pr-0.5 pl-2 text-2xs text-fg-subtle" style={{ width: LAYER_COLUMN, height: animations.length ? 36 : 24 }} role="columnheader">
              <span className="flex-1 truncate">{layers.length} {layers.length === 1 ? 'layer' : 'layers'} · {(frames.reduce((sum, f) => sum + f.duration, 0) / 1000).toFixed(2)} s</span>
              <IconButton label="New layer" shortcut="Shift+N" icon={Plus} className="-mb-px" onClick={() => addLayer(path)} />
            </div>
            <div className="relative" style={{ height: animations.length ? 36 : 24 }}>
              {animations.length ? <AnimationBars path={path} animations={animations} active={ui.animation} /> : null}
              <div className="absolute bottom-0 left-0 flex">
                {frames.map((f, i) => (
                  <FrameHeader key={i} path={path} index={i} duration={f.duration} current={i === frame} selected={selected.includes(i)} onPick={(e) => pickFrame(i, e)} selection={selected} approved={approved.has(i)} approvedIn={approved.get(i) ?? null} allApproved={selected.every((s) => approved.has(s))} />
                ))}
              </div>
            </div>
          </div>
          {rows.map((layer) => (
            <div key={layer.id} className={cn('flex', layer.id === activeLayer && 'bg-accent-soft/40')} role="row">
              <LayerRow path={path} layer={layer} active={layer.id === activeLayer} index={layers.indexOf(layer)} count={layers.length} script={scriptOf(layer)?.name ?? null} />
              {(states.get(layer.id) ?? []).map((state, i) => (
                <button
                  key={i}
                  type="button"
                  tabIndex={-1}
                  role="gridcell"
                  aria-label={`${layer.name}, frame ${i}: ${state === 'empty' ? 'empty' : state === 'linked' ? 'same pixels as the frame before' : 'drawn'}`}
                  aria-selected={i === frame && layer.id === activeLayer}
                  onClick={(e) => {
                    setPixelView(path, { layer: layer.id })
                    pickFrame(i, e)
                  }}
                  className={cn('relative flex h-7 shrink-0 items-center justify-center border-r border-b border-line/60', selected.includes(i) ? 'bg-accent-soft' : 'hover:bg-hover')}
                  style={{ width: CELL }}
                >
                  {state === 'linked' ? <span aria-hidden className="absolute top-1/2 left-0 h-px w-1/2 -translate-y-1/2 bg-fg-faint" /> : null}
                  <span
                    aria-hidden
                    className={cn(
                      'relative block rounded-full',
                      state === 'empty' ? 'size-1.5 border border-fg-faint' : 'size-2 bg-fg-muted',
                      i === frame && layer.id === activeLayer && state !== 'empty' && 'bg-accent',
                      i === frame && layer.id === activeLayer && state === 'empty' && 'border-accent',
                    )}
                  />
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function askAi(path: string, kind: 'animate' | 'about' | 'variations') {
  const target = currentTarget(path)
  if (!target) return
  draftAgentRequest(kind === 'about' ? askAboutText(target) : quickRequestText(kind, target), requestScope(target))
}

/** "Approve" for the selected frames, or the selected animation: Claude can't change approved work; one click takes it back. */
function ApproveButton({ path, selected, animation, approved }: { path: string; selected: number[]; animation: PixelAnimation | null; approved: Map<number, string | null> }) {
  // The animation picked on its bar (its whole range selected) is approved as a whole.
  const whole = animation && selected.length === animation.to - animation.from + 1 && selected[0] === animation.from ? animation : null
  const all = selected.length > 0 && selected.every((f) => approved.has(f))
  const what = whole ? `“${whole.name}”` : framesPhrase(selected)
  const them = whole || selected.length === 1 ? 'it' : 'them'
  const toggle = () => {
    if (whole) approveAnimation(path, whole.name, !whole.approved)
    else approveFrames(path, selected, !all)
  }
  const on = whole ? !!whole.approved : all
  return (
    <Tooltip content={on ? `Approved: Claude won’t change ${what}. Click to remove the approval.` : `Approve ${what}: Claude won’t change ${them}. You still can.`}>
      <Button size="sm" variant="ghost" icon={BadgeCheck} aria-pressed={on} aria-label={on ? `Remove the approval of ${what}` : `Approve ${what}`} onClick={toggle} className={on ? 'text-success' : undefined} data-testid="pixel-approve">
        <span className="hidden @min-[820px]:inline">{on ? 'Approved' : 'Approve'}</span>
      </Button>
    </Tooltip>
  )
}

function FrameHeader({ path, index, duration, current, selected, selection, onPick, approved, approvedIn, allApproved }: { path: string; index: number; duration: number; current: boolean; selected: boolean; selection: number[]; onPick: (e: ReactMouseEvent) => void; approved: boolean; approvedIn: string | null; allApproved: boolean }) {
  const these = selection.length > 1 ? framesPhrase(selection) : `frame ${index}`
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="relative shrink-0" style={{ width: CELL }}>
          <button
            type="button"
            role="columnheader"
            aria-label={`Frame ${index}, ${duration} ms${current ? ', current' : ''}${approved ? ', approved' : ''}`}
            aria-pressed={selected}
            title={`Frame ${index} · ${duration} ms${approved ? ` · approved${approvedIn ? ` (in “${approvedIn}”)` : ''}` : ''}`}
            onClick={onPick}
            onContextMenu={(e) => {
              if (!selected) onPick(e)
            }}
            className={cn(
              'flex h-5 w-full items-center justify-center border-r border-b border-line/60 text-2xs tabular',
              current ? 'font-semibold text-accent-hover' : selected ? 'text-fg' : 'text-fg-subtle hover:text-fg',
              selected ? 'bg-accent-soft' : approved && 'bg-success-soft',
            )}
          >
            {index}
          </button>
          {/* A frame approved on its own has its own mark; frames of an approved animation share the animation's. */}
          {approved && !approvedIn ? (
            <button
              type="button"
              aria-label={`Remove the approval of frame ${index}`}
              title="Approved: Claude won’t change this frame. Click to remove the approval."
              onClick={() => unapproveFrame(path, index)}
              data-testid="frame-approved"
              className="absolute top-0 right-0 flex size-2.5 items-center justify-center rounded-full bg-success text-panel hover:brightness-110"
            >
              <Check size={7} strokeWidth={4} aria-hidden />
            </button>
          ) : null}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        <ContextMenuItem icon={CopyPlus} onSelect={() => addFrame(path, true)}>
          Duplicate {selection.length > 1 ? framesPhrase(selection) : 'frame'}
        </ContextMenuItem>
        <ContextMenuItem icon={Plus} onSelect={() => addFrame(path, false)}>
          New empty frame after it
        </ContextMenuItem>
        <ContextMenuItem icon={ArrowLeft} onSelect={() => moveFrames(path, -1)}>
          Move left
        </ContextMenuItem>
        <ContextMenuItem icon={ArrowRight} onSelect={() => moveFrames(path, 1)}>
          Move right
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={WandSparkles} onSelect={() => askAi(path, 'about')}>
          Ask AI about {selection.length > 1 ? framesPhrase(selection) : `frame ${index}`}…
        </ContextMenuItem>
        <ContextMenuItem icon={WandSparkles} onSelect={() => askAi(path, 'animate')}>
          Animate from here…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={BadgeCheck} onSelect={() => approveFrames(path, selection.length ? selection : [index], !allApproved)}>
          {allApproved ? `Remove the approval of ${these}` : `Approve ${these} (Claude won’t change ${selection.length > 1 ? 'them' : 'it'})`}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger onSelect={() => deleteFrames(path)}>
          Delete {selection.length > 1 ? framesPhrase(selection) : 'frame'}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function AnimationBars({ path, animations, active }: { path: string; animations: PixelAnimation[]; active: string | null }) {
  const patchDoc = useStudio((s) => s.patchDoc)
  // Overlapping ranges stack on two lanes.
  const lanes: PixelAnimation[][] = [[], []]
  for (const a of animations) (lanes[0]!.some((b) => a.from <= b.to && b.from <= a.to) ? lanes[1]! : lanes[0]!).push(a)
  const select = (a: PixelAnimation) => {
    patchDoc(path, { animation: a.name, frames: Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i) })
    setFrame(path, a.from)
  }
  return (
    <>
      {lanes.flatMap((lane, k) =>
        lane.map((a) => {
          const tone = ANIMATION_TONES[animations.indexOf(a) % ANIMATION_TONES.length]
          return (
            <ContextMenu key={a.name}>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  onClick={() => select(a)}
                  aria-pressed={active === a.name}
                  aria-label={`Animation ${a.name}: frames ${a.from} to ${a.to}${a.loop ? ', loops' : ''}`}
                  className={cn('absolute flex h-[13px] items-center gap-1 overflow-hidden rounded-sm px-1 text-2xs leading-none font-medium whitespace-nowrap text-fg', active === a.name ? 'opacity-100' : 'opacity-75 hover:opacity-100')}
                  style={{ left: a.from * CELL + 1, width: (a.to - a.from + 1) * CELL - 2, top: k * 7 + 1, background: `color-mix(in srgb, ${tone} 38%, transparent)`, boxShadow: active === a.name ? `inset 0 0 0 1px ${tone}` : undefined }}
                >
                  {a.loop ? <Repeat size={8} strokeWidth={2.5} aria-hidden className="shrink-0" /> : null}
                  <span className="truncate">{a.name.includes('@') ? <>{a.name.split('@')[0]} <span className="opacity-70">→ {a.name.split('@')[1]}</span></> : a.name}</span>
                </button>
              </ContextMenuTrigger>
              {a.approved ? (
                <button
                  type="button"
                  aria-label={`Remove the approval of “${a.name}”`}
                  title={`Approved: Claude won’t change “${a.name}”. Click to remove the approval.`}
                  onClick={() => approveAnimation(path, a.name, false)}
                  data-testid="animation-approved"
                  className="absolute flex h-[13px] items-center justify-center rounded-sm bg-success px-0.5 text-panel hover:brightness-110"
                  style={{ left: (a.to + 1) * CELL - 15, top: k * 7 + 1 }}
                >
                  <Check size={9} strokeWidth={3.5} aria-hidden />
                </button>
              ) : null}
              <ContextMenuContent className="min-w-52">
                <ContextMenuItem icon={Play} onSelect={() => {
                  select(a)
                  patchDoc(path, { playing: true })
                }}>
                  Play “{a.name}”
                </ContextMenuItem>
                <ContextMenuItem icon={Repeat} onSelect={() => userApply(path, [{ op: 'setAnimation', name: a.name, from: a.from, to: a.to, loop: !a.loop }], a.loop ? 'Play once' : 'Loop animation')}>
                  {a.loop ? 'Play once (no loop)' : 'Loop'}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => userApply(path, [{ op: 'setAnimation', name: a.name, from: a.from, to: a.to, direction: a.direction === 'pingpong' ? 'forward' : 'pingpong' }], 'Animation direction')}>
                  {a.direction === 'pingpong' ? 'Play forward' : 'Play there and back (ping-pong)'}
                </ContextMenuItem>
                {a.name.includes('@') ? null : (
                  <>
                    <ContextMenuSeparator />
                    <ContextMenuItem icon={Compass} onSelect={() => addDirections(path, a.name, '4')}>
                      4 directions (copies to redraw per direction)
                    </ContextMenuItem>
                    <ContextMenuItem icon={Compass} onSelect={() => addDirections(path, a.name, '8')}>
                      8 directions
                    </ContextMenuItem>
                  </>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem icon={BadgeCheck} onSelect={() => approveAnimation(path, a.name, !a.approved)}>
                  {a.approved ? `Remove the approval of “${a.name}”` : `Approve “${a.name}” (Claude won’t change it)`}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem icon={Trash2} danger onSelect={() => userApply(path, [{ op: 'removeAnimation', name: a.name }], 'Delete animation')}>
                  Delete the animation (keeps the frames)
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        }),
      )}
    </>
  )
}

const QUICK_NAMES = ['idle', 'walk', 'run', 'jump', 'attack', 'hurt']

function NewAnimation({ path, selected, animations }: { path: string; selected: number[]; animations: PixelAnimation[] }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const from = Math.min(...selected)
  const to = Math.max(...selected)
  const create = (n: string) => {
    const clean = n.trim()
    if (!clean) return
    const existing = animations.find((a) => a.name.toLowerCase() === clean.toLowerCase())
    if (userApply(path, [{ op: 'setAnimation', name: existing?.name ?? clean, from, to }], existing ? 'Change animation' : 'New animation')) {
      useStudio.getState().patchDoc(path, { animation: existing?.name ?? clean })
      setOpen(false)
      setName('')
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={`Name ${from === to ? `frame ${from}` : `frames ${from}–${to}`} as an animation the game can play`}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost" icon={Plus} aria-label="New animation">
            <span className="hidden @min-[900px]:inline">Animation</span>
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent padded align="start" className="w-64">
        <p className="mb-2 text-xs text-fg-muted">
          {from === to ? `Frame ${from}` : `Frames ${from}–${to}`} become an animation the game plays by name. Select a range of frames first (Shift+click their numbers).
        </p>
        <div className="mb-2 flex flex-wrap gap-1">
          {QUICK_NAMES.map((n) => (
            <Button key={n} size="sm" variant="secondary" onClick={() => create(n)}>
              {n}
            </Button>
          ))}
        </div>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            create(name || freeAnimationName(animations))
          }}
        >
          <Input size="sm" value={name} placeholder="Other name" aria-label="Animation name" onChange={(e) => setName(e.target.value)} className="flex-1" />
          <Button size="sm" variant="primary" type="submit">
            Create
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function LayerRow({ path, layer, active, index, count, script }: { path: string; layer: PixelLayer; active: boolean; index: number; count: number; script: string | null }) {
  const [renaming, setRenaming] = useState(false)
  const part = layer.tags.find((t) => t.startsWith('part:'))?.slice(5) ?? null
  const update = (patch: { name?: string; visible?: boolean; locked?: boolean; opacity?: number; tags?: string[] }, label: string) =>
    userApply(path, [{ op: 'updateLayer', layer: layer.id, ...patch }], label)
  return (
    <div
      className={cn('sticky left-0 z-10 flex h-7 shrink-0 items-center gap-0.5 border-r border-b border-line/60 pr-1 pl-1', active ? 'bg-raised' : 'bg-panel')}
      style={{ width: LAYER_COLUMN }}
      role="rowheader"
      onClick={() => setPixelView(path, { layer: layer.id })}
    >
      <IconButton label={layer.visible ? `Hide “${layer.name}”` : `Show “${layer.name}”`} icon={layer.visible ? Eye : EyeOff} className={layer.visible ? '' : 'text-fg-faint'} onClick={(e) => {
        e.stopPropagation()
        update({ visible: !layer.visible }, layer.visible ? 'Hide layer' : 'Show layer')
      }} />
      <IconButton label={layer.locked ? (layer.lockedBy === 'ai' ? `Locked by Claude. Click to unlock “${layer.name}”` : `Locked: Claude can’t change or unlock it. Click to unlock “${layer.name}”`) : `Lock “${layer.name}” (no one draws on it, and Claude can’t change it)`} icon={layer.locked ? Lock : LockOpen} className={layer.locked ? 'text-warning' : 'text-fg-faint'} onClick={(e) => {
        e.stopPropagation()
        update({ locked: !layer.locked }, layer.locked ? 'Unlock layer' : 'Lock layer')
      }} />
      <div className="min-w-0 flex-1" onDoubleClick={() => setRenaming(true)}>
        <InlineText
          value={layer.name}
          required
          maxLength={80}
          autoEdit={renaming}
          onEditingChange={(editing) => {
            if (!editing) setRenaming(false)
          }}
          aria-label="Layer name"
          className={cn('text-xs', active ? 'font-medium text-fg' : 'text-fg-muted', !layer.visible && 'text-fg-faint')}
          onCommit={(name) => update({ name }, 'Rename layer')}
        />
      </div>
      {part ? <span className="shrink-0 rounded-sm bg-raised px-1 text-2xs text-fg-subtle" title={`Part: ${part}`}>{part}</span> : null}
      {layer.opacity < 1 ? <span className="shrink-0 text-2xs text-fg-subtle tabular" title="Opacity">{Math.round(layer.opacity * 100)}%</span> : null}
      {script ? (
        <Tooltip content={`Drawn by the AI from a script (“${script}”). See “Made by the AI” on the right.`}>
          <Code size={12} strokeWidth={1.75} className="shrink-0 text-info" aria-label="Drawn by a script" />
        </Tooltip>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More for “${layer.name}”`} onClick={(e) => e.stopPropagation()} className="flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
            <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <div className="px-2 py-1.5">
            <p className="mb-1 text-xs text-fg-muted">Opacity</p>
            <Slider value={layer.opacity} min={0} max={1} step={0.05} withInput precision={2} onCommit={(opacity) => update({ opacity }, 'Layer opacity')} onChangeEnd={(opacity) => update({ opacity }, 'Layer opacity')} />
          </div>
          <div className="px-2 pb-1.5">
            <p className="mb-1 text-xs text-fg-muted">Part name (for layered characters)</p>
            <Input
              size="sm"
              defaultValue={part ?? ''}
              placeholder="e.g. head, arm-left"
              aria-label="Part name"
              onKeyDown={(e) => e.stopPropagation()}
              onBlur={(e) => {
                const value = e.target.value.trim().toLowerCase().replace(/\s+/g, '-')
                if (value === (part ?? '')) return
                update({ tags: [...layer.tags.filter((t) => !t.startsWith('part:')), ...(value ? [`part:${value}`] : [])] }, 'Layer part')
              }}
            />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={Copy} onSelect={() => addLayer(path, layer.id)}>
            Duplicate layer
          </DropdownMenuItem>
          <DropdownMenuItem icon={Merge} disabled={index === 0} onSelect={() => userApply(path, [{ op: 'mergeDown', layer: layer.id }], 'Merge layer down')}>
            Merge into the layer below
          </DropdownMenuItem>
          <DropdownMenuItem icon={ArrowUp} disabled={index === count - 1} onSelect={() => userApply(path, [{ op: 'moveLayer', layer: layer.id, index: index + 1 }], 'Move layer up')}>
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem icon={ArrowDown} disabled={index === 0} onSelect={() => userApply(path, [{ op: 'moveLayer', layer: layer.id, index: index - 1 }], 'Move layer down')}>
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            icon={WandSparkles}
            onSelect={() => {
              setPixelView(path, { layer: layer.id })
              const target = currentTarget(path, { layer: true })
              if (target) draftAgentRequest(askAboutText(target), requestScope(target))
            }}
          >
            Ask AI about this layer…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={Trash2} danger disabled={count === 1} onSelect={() => userApply(path, [{ op: 'removeLayer', layer: layer.id }], 'Delete layer')}>
            Delete layer
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
