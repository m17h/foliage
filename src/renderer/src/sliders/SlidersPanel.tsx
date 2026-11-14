/**
 * The Sliders panel: the project's sliders, floating in a corner of the
 * world (bottom right until dragged to another; the editor and the running
 * game alike), grouped, compact; made small it is a pill.
 * Nothing shows for a project without sliders; Find ("Sliders"), the View
 * menu and every setting's "Make a slider for this" lead here, and the
 * empty panel says how to get one. When the AI makes or changes a slider the
 * panel opens (if closed) and that slider lights up once, without taking
 * focus.
 *
 * A row: the label, the value (double-click to type), and the control
 * (track, switch, color or choice). Right-click or "…" for the slider's
 * menu: Edit…, Reset, Move up/down, Remove (the game keeps its look) and
 * "Remove and put back how it was".
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Ellipsis, Pencil, RotateCcw, SlidersVertical, Sparkles, Trash, Undo2, X, ArrowUp, ArrowDown } from 'lucide-react'
import { Slider as SliderPrimitive } from 'radix-ui'
import {
  Button,
  ColorField,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SegmentedControl,
  Switch,
  Tooltip,
  floatingSurface,
  useToastsShown,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { groupSliders, sliderDefault, sliderRange, type Slider } from '@shared/sliders/format'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { isEmptyWorld } from '@shared/scene-ops'
import { beginDrag, dragTo, endDrag, setValue, sliderContext, useSlidersStore } from './store'
import { moveSlider, removeSlider, resetSlider } from './actions'
import { qualityLimitNote, toggleSlidersPanel, trackGradient, useSlidersPanel, valueText, type PanelCorner } from './describe'
import { useTerrainStore } from '@/terrain/store'
import { useLayersStore } from '@/layers2d/store'
import { SLIDERS_NARROW, occupySliders, overlayStore } from '@/viewport/overlay-zones'
import { useZones } from '@/viewport/use-zones'
import { useWorldInFront } from '@/shell/shell-store'
import { SliderEditor } from './SliderEditor'

const HIGHLIGHT_MS = 2400

export function SlidersPanel() {
  const connected = useSlidersStore((s) => s.connected && !s.loading)
  const sliders = useSlidersStore((s) => s.doc.sliders)
  const error = useSlidersStore((s) => s.error)
  const reveal = useSlidersStore((s) => s.reveal)
  const open = useSlidersPanel((s) => s.open)
  const emptyPinned = useSlidersPanel((s) => s.emptyPinned)
  const collapsed = useSlidersPanel((s) => s.collapsed)
  const corner = useSlidersPanel((s) => s.corner)
  const hasScene = useSceneStore((s) => s.doc !== null)
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const emptyWorld = useSceneStore((s) => isEmptyWorld(s.doc))
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const [lit, setLit] = useState<string[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  // A narrow viewport shows the panel as its pill until it is opened (overlay-zones.ts).
  const viewportWidth = overlayStore((s) => s.width)
  const narrow = viewportWidth > 0 && viewportWidth < SLIDERS_NARROW
  const [narrowOpen, setNarrowOpen] = useState(false)
  // The 2D Layers popover hangs from the toolbar over the right of the view: the panel waits small, bottom left.
  const layersOpen = useLayersStore((s) => s.open) && flat
  const zones = useZones()
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 252, height: 160 })
  const toasts = useToastsShown()
  const worldInFront = useWorldInFront()
  const shown = worldInFront && connected && hasScene && open && (sliders.length > 0 || emptyPinned || !!error)
  const small = collapsed || (narrow && !narrowOpen) || layersOpen
  const effective: PanelCorner = layersOpen ? 'bl' : emptyWorld && !playing && corner[0] === 'b' ? (`t${corner[1]}` as PanelCorner) : corner
  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const measure = () => setSize((prev) => (prev.width === el.offsetWidth && prev.height === el.offsetHeight ? prev : { width: el.offsetWidth, height: el.offsetHeight }))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  })
  useEffect(() => {
    occupySliders(shown && !playing ? { corner: effective, width: size.width, height: size.height } : null)
    return () => occupySliders(null)
  }, [shown, playing, effective, size.width, size.height])

  // The AI made or changed sliders: show them and light them up once (focus stays where it is).
  useEffect(() => {
    if (!reveal || Date.now() - reveal.at > 5000) return
    const panel = useSlidersPanel.getState()
    panel.setOpen(true)
    if (panel.collapsed) panel.setCollapsed(false)
    setLit(reveal.ids)
    const timer = setTimeout(() => setLit([]), HIGHLIGHT_MS)
    requestAnimationFrame(() => {
      const row = bodyRef.current?.querySelector<HTMLElement>(`[data-slider-id="${CSS.escape(reveal.ids[0] ?? '')}"]`)
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => clearTimeout(timer)
  }, [reveal])

  const groups = useMemo(() => groupSliders(sliders), [sliders])
  if (!shown) return null

  // Where it sits: the chosen corner, clear of what the viewport shows there (the axis gizmo,
  // a tool rail and its bar, the 2D zoom readout; overlay-zones.ts) and of the empty-world
  // card at the bottom (it then sits at the top). Over the game, plain corners.
  const z = zones.sliders
  const margin = 12
  const top = effective[0] === 't'
  const left = effective[1] === 'l'
  // Toasts are the window's, bottom right: step over them when this corner is that corner.
  const region = panelRef.current?.offsetParent?.getBoundingClientRect()
  const overToasts = toasts > 0 && !top && !left && !!region && region.right > window.innerWidth - 340 && region.bottom > window.innerHeight - 120
  const toastLift = overToasts ? (document.querySelector('section[aria-label=Notifications]')?.getBoundingClientRect().height ?? 0) + 8 : 0
  const placeStyle: React.CSSProperties = playing
    ? { [top ? 'top' : 'bottom']: margin, [left ? 'left' : 'right']: margin }
    : {
        top: top ? (z.top ?? margin) : undefined,
        bottom: top ? undefined : (z.bottom ?? margin) + toastLift,
        left: left ? (z.left ?? margin) : undefined,
        right: left ? undefined : (z.right ?? margin),
        maxWidth: z.maxWidth,
        ...(small ? {} : { maxHeight: Math.min(560, z.maxHeight - toastLift) }),
      }

  /** Dragging the header (or the pill) moves the panel; letting go puts it in the nearest corner. A click without moving is a click. */
  const onDragStart = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('[data-no-drag]')) return
    const panel = panelRef.current
    const region = panel?.offsetParent as HTMLElement | null
    if (!panel || !region) return
    const x0 = event.clientX
    const y0 = event.clientY
    let moved = false
    const target = event.currentTarget
    target.setPointerCapture?.(event.pointerId)
    const move = (e: PointerEvent) => {
      const dx = e.clientX - x0
      const dy = e.clientY - y0
      if (!moved && Math.hypot(dx, dy) < 4) return
      moved = true
      setDrag({ dx, dy })
    }
    const up = (e: PointerEvent) => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      setDrag(null)
      if (!moved) return
      const r = region.getBoundingClientRect()
      const next = `${e.clientY < r.top + r.height / 2 ? 't' : 'b'}${e.clientX < r.left + r.width / 2 ? 'l' : 'r'}` as PanelCorner
      useSlidersPanel.getState().setCorner(next)
      // Swallow the click that ends a drag.
      target.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true })
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const shell = (children: ReactNode, pill: boolean) => (
    <div
      ref={panelRef}
      className={cn(
        floatingSurface,
        'pointer-events-auto absolute z-30 flex flex-col bg-overlay/95 backdrop-blur-sm',
        pill ? 'rounded-full' : 'w-[252px]',
        drag ? 'cursor-grabbing opacity-90' : null,
      )}
      style={{ ...placeStyle, ...(drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
      data-testid="sliders-panel"
      data-editor-overlay=""
      data-corner={effective}
      role="region"
      aria-label="Sliders"
      // Clicks here never reach the viewport or the game below.
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )

  if (small) {
    // A small pill: still there (and how many), one click opens it, drag it to another corner.
    return shell(
      <button
        type="button"
        className="flex h-7 cursor-grab items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-fg hover:bg-hover/60"
        aria-expanded={false}
        aria-label={`Show sliders (${sliders.length})`}
        title="Drag to another corner"
        data-testid="sliders-pill"
        onPointerDown={onDragStart}
        onClick={() => {
          useSlidersPanel.getState().setCollapsed(false)
          if (narrow) setNarrowOpen(true)
          if (layersOpen) useLayersStore.getState().setOpen(false)
        }}
      >
        <SlidersVertical size={13} strokeWidth={1.75} aria-hidden className="text-fg-subtle" />
        Sliders
        {sliders.length ? <span className="font-normal text-fg-subtle tabular-nums">{sliders.length}</span> : null}
      </button>,
      true,
    )
  }

  return shell(
    <>
      <div className="flex h-8 shrink-0 cursor-grab items-center gap-1 pr-1 pl-2.5" onPointerDown={onDragStart} title="Drag to another corner" data-testid="sliders-header">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-fg"
          onClick={() => {
            useSlidersPanel.getState().setCollapsed(true)
            setNarrowOpen(false)
          }}
          aria-expanded
          aria-label="Make the sliders small"
        >
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
          Sliders
        </button>
        <span data-no-drag="" className="flex items-center gap-1">
          <PanelMenu />
          <IconButton label="Hide sliders" icon={X} onClick={() => useSlidersPanel.getState().setOpen(false)} />
        </span>
      </div>
      <div ref={bodyRef} className="min-h-0 overflow-y-auto px-2.5 pb-2.5" data-testid="sliders-body">
        {error ? <p className="pb-2 text-xs text-warning">The sliders file cannot be read, so these are the last good ones. Ask the AI to fix it. ({error})</p> : null}
        {!sliders.length ? <EmptySliders /> : null}
        {groups.map((group, gi) => (
          <div key={group.group ?? '_'} className={cn(gi > 0 && 'mt-2 border-t border-line pt-2')}>
            {group.group ? <div className="pb-0.5 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">{group.group}</div> : null}
            {group.sliders.map((slider) => (
              <SliderRow key={slider.id} slider={slider} lit={lit.includes(slider.id)} first={sliders[0]?.id === slider.id} last={sliders.at(-1)?.id === slider.id} />
            ))}
          </div>
        ))}
      </div>
    </>,
    false,
  )
}

function EmptySliders() {
  return (
    <div className="flex flex-col gap-2 py-1 text-xs text-fg-muted">
      <p>
        Sliders let you tune your game by dragging: grass density, the color of the light, how high the player jumps.
      </p>
      <p className="text-fg-subtle">Ask the AI for one, or right-click any setting and choose Make a slider for this.</p>
      <Button size="sm" variant="accent" icon={Sparkles} onClick={() => draftAgentRequest('Make me a slider for ')}>
        Ask the AI for a slider
      </Button>
    </div>
  )
}

function PanelMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="Sliders options" icon={Ellipsis} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem icon={Sparkles} onSelect={() => draftAgentRequest('Make me a slider for ')}>
          Ask the AI for a slider…
        </DropdownMenuItem>
        <DropdownMenuItem icon={SlidersVertical} disabled>
          Right-click any setting to make one
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- a row ----------------------------------------------------------------------------------

function SliderRow({ slider, lit, first, last }: { slider: Slider; lit: boolean; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false)
  const problems = useSlidersStore((s) => s.problems[slider.id])
  // Re-read when the scene's Quality or a terrain changes.
  useSceneStore((s) => s.doc?.environment.quality)
  useTerrainStore((s) => s.docVersion)
  const limit = qualityLimitNote(slider, sliderContext())
  const menu = (Item: typeof DropdownMenuItem | typeof ContextMenuItem, Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator) => (
    <>
      <Item icon={Pencil} onSelect={() => setTimeout(() => setEditing(true), 60)}>
        Edit…
      </Item>
      <Item icon={RotateCcw} disabled={sliderDefault(slider) === slider.value} onSelect={() => resetSlider(slider.id)}>
        Reset to {valueText({ ...slider, value: sliderDefault(slider) })}
      </Item>
      <Separator />
      <Item icon={ArrowUp} disabled={first} onSelect={() => moveSlider(slider.id, -1)}>
        Move up
      </Item>
      <Item icon={ArrowDown} disabled={last} onSelect={() => moveSlider(slider.id, 1)}>
        Move down
      </Item>
      <Separator />
      <Item icon={Trash} onSelect={() => removeSlider(slider.id, false)}>
        Remove slider
      </Item>
      <Item icon={Undo2} onSelect={() => removeSlider(slider.id, true)}>
        Remove and put back how it was
      </Item>
    </>
  )
  const warning = problems?.length ? problems[0] : null
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <PopoverAnchor asChild>
            <div
              data-slider-id={slider.id}
              className={cn(
                'group/row -mx-1.5 rounded-md px-1.5 py-1 transition-[background-color,box-shadow] duration-700',
                lit ? 'bg-accent/15 shadow-[inset_0_0_0_1px_var(--color-accent-line)]' : 'hover:bg-hover/60',
              )}
            >
              <div className="flex h-5 items-center gap-1">
                <Tooltip content={slider.description ?? warning ?? null}>
                  <span className={cn('min-w-0 flex-1 truncate text-xs', warning ? 'text-warning' : 'text-fg-muted')}>{slider.label}</span>
                </Tooltip>
                {slider.kind === 'number' ? <ValueText slider={slider} /> : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label={`${slider.label} options`} icon={Ellipsis} size="sm" className="-mr-1 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">{menu(DropdownMenuItem, DropdownMenuSeparator)}</DropdownMenuContent>
                </DropdownMenu>
              </div>
              <SliderControl slider={slider} />
              {limit ? <p className="pt-0.5 text-[11px] leading-4 text-fg-subtle" data-testid="slider-limit">{limit}</p> : null}
            </div>
          </PopoverAnchor>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
      </ContextMenu>
      <PopoverContent
        side={useSlidersPanel.getState().corner[1] === 'l' ? 'right' : 'left'}
        align="end"
        sideOffset={10}
        className="w-72 p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
        // Focus coming back from the menu that opened it is not "leaving" the editor; clicks outside still close it.
        onFocusOutside={(event) => event.preventDefault()}
      >
        {editing ? <SliderEditor id={slider.id} onClose={() => setEditing(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** The value; double-click to type one (Enter sets it, Esc cancels). */
function ValueText({ slider }: { slider: Slider }) {
  const [typing, setTyping] = useState<string | null>(null)
  if (typing !== null) {
    return (
      <input
        autoFocus
        data-ui-consume-escape=""
        className="h-5 w-16 rounded border border-accent bg-raised px-1 text-right text-xs text-fg tabular-nums outline-none"
        value={typing}
        aria-label={`${slider.label} value`}
        onChange={(event) => setTyping(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={() => {
          const n = Number(typing.replace(',', '.').replace(/[^\d.+-eE]/g, ''))
          if (typing.trim() && Number.isFinite(n)) setValue(slider.id, n)
          setTyping(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
          else if (event.key === 'Escape') {
            event.stopPropagation()
            setTyping(null)
          }
        }}
      />
    )
  }
  return (
    <button
      type="button"
      className="h-5 shrink-0 rounded px-1 text-right text-xs text-fg tabular-nums hover:bg-hover"
      title="Double-click to type a value"
      onDoubleClick={() => setTyping(String(slider.value))}
    >
      {valueText(slider)}
    </button>
  )
}

function SliderControl({ slider }: { slider: Slider }) {
  if (slider.kind === 'switch') {
    return (
      <div className="flex h-6 items-center">
        <Switch checked={slider.value === true} onCheckedChange={(on) => setValue(slider.id, on)} aria-label={slider.label} />
        <span className="ml-2 text-xs text-fg-subtle">{slider.value ? 'On' : 'Off'}</span>
      </div>
    )
  }
  if (slider.kind === 'color') {
    return (
      <ColorField
        value={String(slider.value)}
        className="w-full"
        aria-label={slider.label}
        onChangeStart={() => beginDrag(slider.id)}
        onChange={(color) => dragTo(slider.id, color)}
        onChangeEnd={() => endDrag(slider.id)}
        onCommit={(color) => setValue(slider.id, color)}
      />
    )
  }
  if (slider.kind === 'choice') {
    const options = slider.options ?? []
    const short = options.length <= 3 && options.every((o) => o.length <= 8)
    return short ? (
      <SegmentedControl value={String(slider.value)} onValueChange={(v) => setValue(slider.id, v)} options={options.map((o) => ({ value: o, label: o }))} size="sm" fullWidth />
    ) : (
      <Select value={String(slider.value)} onValueChange={(v) => setValue(slider.id, v)} options={options.map((o) => ({ value: o, label: o }))} size="sm" />
    )
  }
  return <NumberTrack slider={slider} />
}

/**
 * The track: drags are one undo step; the handle follows the pointer every
 * frame (heavy targets are throttled in the store, never the handle).
 */
function NumberTrack({ slider }: { slider: Slider }) {
  const [min, max] = sliderRange(slider)
  const dragging = useRef(false)
  const gradient = trackGradient(slider)
  const value = typeof slider.value === 'number' ? slider.value : min
  const step = slider.step ?? (max - min) / 1000
  return (
    <SliderPrimitive.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      aria-label={slider.label}
      data-testid="slider-track"
      className="group/slider relative flex h-5 w-full touch-none items-center select-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        dragging.current = true
        beginDrag(slider.id)
      }}
      onValueChange={([next]) => {
        if (next === undefined) return
        if (dragging.current) dragTo(slider.id, next)
        else setValue(slider.id, next)
      }}
      onValueCommit={() => {
        if (!dragging.current) return
        dragging.current = false
        endDrag(slider.id)
      }}
    >
      <SliderPrimitive.Track className="relative h-1 grow overflow-hidden rounded-full bg-active" style={gradient ? { background: gradient, height: 6 } : undefined}>
        {gradient ? null : <SliderPrimitive.Range className="absolute h-full rounded-full bg-fg-subtle group-hover/slider:bg-fg-muted" />}
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={slider.label}
        className="block size-3.5 rounded-full border border-line bg-fg shadow-popover transition-transform duration-100 ease-out hover:scale-110 focus-visible:outline-2 focus-visible:outline-accent active:scale-110"
      />
    </SliderPrimitive.Root>
  )
}

/** View menu: Sliders (checked while the panel shows). */
export function SlidersMenuItem() {
  const shown = useSlidersPanel((s) => s.open && (s.emptyPinned || useSlidersStore.getState().doc.sliders.length > 0))
  useSlidersStore((s) => s.doc.sliders.length)
  return (
    <DropdownMenuCheckboxItem checked={shown} onCheckedChange={() => toggleSlidersPanel()} onSelect={(event) => event.preventDefault()}>
      Sliders
    </DropdownMenuCheckboxItem>
  )
}

export function SlidersToolbarButton(): ReactNode {
  const count = useSlidersStore((s) => s.doc.sliders.length)
  const open = useSlidersPanel((s) => s.open)
  if (!count) return null
  return <IconButton label={open ? 'Hide sliders' : 'Show sliders'} icon={SlidersVertical} pressed={open} onClick={() => useSlidersPanel.getState().toggle()} />
}
