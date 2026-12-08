/**
 * The Tuning panel: the project's own controls (sliders, switches, choices,
 * colors and buttons; `sliders.json`), floating in a corner of the world
 * (bottom right until dragged to another), the same panel over the running
 * and the paused game. Grouped in collapsible sections ("Player", "World",
 * "Look", "Game"); made small it is a pill.
 *
 * Simple first: a number is its label, its value (click to type) and a track
 * (double-click it to reset; a faint tick marks where Reset goes); a switch,
 * a color and a list are one line; a button is one wide button (it works
 * while the game runs, also paused). Depth is behind each row's "…" (and a
 * right-click): Edit… (kind, range, options, how each setting follows,
 * "Ask the AI to change this…"), Reset, Show while playing, Move, Remove.
 *
 * While playing, every pointer gesture hands the keyboard back to the game
 * (arrow keys move the player, not the slider), and when some controls are
 * starred ("Show while playing") only those show, as a pill that opens on
 * hover; paused, everything shows. When the AI makes or changes a control the
 * panel opens (if closed) and that row lights up once, without taking focus.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Gamepad2,
  MousePointerClick,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  ToggleRight,
  Trash,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  ColorField,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SegmentedControl,
  Slider,
  Switch,
  Tooltip,
  floatingSurface,
  useToastsShown,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { drivenValue, groupSliders, sliderDefault, sliderRange, type Slider as SliderDef, type SliderValue } from '@shared/sliders/format'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useSceneStore } from '@/store/scene'
import { usePlayStore, playStore } from '@/store/play'
import { isEmptyWorld } from '@shared/scene-ops'
import { focusPlayFrame } from '@/play/frames'
import { beginDrag, dragTo, endDrag, setValue, sliderContext, useSlidersStore } from './store'
import { addControl, moveSlider, pressButton, removeSlider, resetSlider, setSliderInPlay, setSliderOn } from './actions'
import { qualityLimitNote, toggleSlidersPanel, trackGradient, useSlidersPanel, valueText, type PanelCorner } from './describe'
import { useTerrainStore } from '@/terrain/store'
import { useLayersStore } from '@/layers2d/store'
import { SLIDERS_NARROW, SLIDERS_WIDTH, occupySliders, overlayStore } from '@/viewport/overlay-zones'
import { useZones } from '@/viewport/use-zones'
import { useWorldInFront } from '@/shell/shell-store'
import { SliderEditor } from './SliderEditor'

const HIGHLIGHT_MS = 2400
const NONE: string[] = []

/** Words the panel uses for itself (one place, so the title, tooltips and menus agree). */
export const TUNING = 'Tuning'

/** Examples on the empty panel (2D games get their own third one): they fill in the chat, the user sends them. */
const EXAMPLES = [
  { label: 'Player run speed', ask: 'Make me a Tuning slider for the player’s run speed.' },
  { label: 'Glow on/off', ask: 'Make me a Tuning control to turn the glow (bloom) on and off, with its strength.' },
  { label: 'Fog amount', ask: 'Make me a Tuning slider for how foggy it is.' },
]
const EXAMPLES_2D = [
  EXAMPLES[0]!,
  EXAMPLES[1]!,
  { label: 'Camera zoom', ask: 'Make me a Tuning slider for how close the camera is.' },
]
const ASK = 'Make me a Tuning control for '

/**
 * While the game is playing, a pointer gesture in the panel hands the keyboard back to the game
 * (arrow keys and Space move the player, never a slider). Keyboard use of the panel keeps focus.
 */
function giveBackFocus(delay = 0): void {
  if (playStore.getState().status !== 'playing') return
  setTimeout(() => {
    const active = document.activeElement as HTMLElement | null
    if (active?.closest('input, textarea, [data-ui-consume-escape], [role="menu"], [role="listbox"], [role="dialog"]')) return
    focusPlayFrame()
  }, delay)
}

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
  const status = usePlayStore((s) => s.status)
  const playing = status !== 'stopped'
  const running = status === 'playing'
  const [lit, setLit] = useState<string[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  // A narrow viewport shows the panel as its pill until it is opened (overlay-zones.ts).
  const viewportWidth = overlayStore((s) => s.width)
  const narrow = viewportWidth > 0 && viewportWidth < SLIDERS_NARROW
  const [narrowOpen, setNarrowOpen] = useState(false)
  // The 2D Layers popover hangs from the toolbar over the right of the view: the panel waits small, bottom left.
  const layersOpen = useLayersStore((s) => s.open) && flat && !playing
  const zones = useZones()
  const [size, setSize] = useState<{ width: number; height: number }>({ width: SLIDERS_WIDTH, height: 160 })
  const [hover, setHover] = useState(false)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toasts = useToastsShown()
  const worldInFront = useWorldInFront()
  // Starred controls ("Show while playing"): while the game runs only they show, as a pill that opens on hover.
  const starred = useMemo(() => sliders.filter((s) => s.inPlay), [sliders])
  const playCompact = running && starred.length > 0
  const shown = worldInFront && connected && hasScene && open && (sliders.length > 0 || emptyPinned || !!error)
  const small = collapsed || (narrow && !narrowOpen) || layersOpen || (playCompact && !hover)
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
    occupySliders(shown ? { corner: effective, width: size.width, height: size.height } : null)
    return () => occupySliders(null)
  }, [shown, effective, size.width, size.height])
  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
  }, [])

  // The AI made or changed controls: show them and light them up once (focus stays where it is).
  useEffect(() => {
    if (!reveal || Date.now() - reveal.at > 5000) return
    const panel = useSlidersPanel.getState()
    panel.setOpen(true)
    if (panel.collapsed) panel.setCollapsed(false)
    setLit(reveal.ids)
    for (const id of reveal.ids) {
      const group = sliders.find((s) => s.id === id)?.group
      if (group) openGroup(group)
    }
    const timer = setTimeout(() => setLit([]), HIGHLIGHT_MS)
    requestAnimationFrame(() => {
      const row = bodyRef.current?.querySelector<HTMLElement>(`[data-slider-id="${CSS.escape(reveal.ids[0] ?? '')}"]`)
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new reveal lights rows up
  }, [reveal])

  const visible = playCompact ? starred : sliders
  const groups = useMemo(() => groupSliders(visible), [visible])
  if (!shown) return null

  // Where it sits: the chosen corner, clear of what the view shows there (the axis gizmo, a tool
  // rail and its bar, the 2D zoom readout, bars over the paused game; overlay-zones.ts) and of the
  // empty-world card at the bottom (it then sits at the top). It always fits the view's height.
  const z = zones.sliders
  const margin = 12
  const top = effective[0] === 't'
  const left = effective[1] === 'l'
  // Toasts are the window's, bottom right: step over them when this corner is that corner.
  const region = panelRef.current?.offsetParent?.getBoundingClientRect()
  const overToasts = toasts > 0 && !top && !left && !!region && region.right > window.innerWidth - 340 && region.bottom > window.innerHeight - 120
  const toastLift = overToasts ? (document.querySelector('section[aria-label=Notifications]')?.getBoundingClientRect().height ?? 0) + 8 : 0
  // While the game runs, games keep their hints and bars along the bottom: opened in a bottom corner
  // (from its pill on hover too), the panel stands above that band instead of over it.
  const hudLift = running && !top && !small ? Math.round(Math.min(120, Math.max(64, (region?.height ?? 600) * 0.14))) : 0
  const placeStyle: React.CSSProperties = {
    top: top ? (z.top ?? margin) : undefined,
    bottom: top ? undefined : (z.bottom ?? margin) + Math.max(toastLift, hudLift),
    left: left ? (z.left ?? margin) : undefined,
    right: left ? undefined : (z.right ?? margin),
    maxWidth: z.maxWidth,
    ...(small ? {} : { maxHeight: Math.max(120, Math.min(playing ? 9999 : 620, z.maxHeight - Math.max(toastLift, hudLift))) }),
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

  // While the pointer is over it (a moment's grace when it leaves): starred-only in Play opens from its
  // pill, and the panel is fully there; while the game runs and the pointer is elsewhere it lets the
  // game (and its HUD) show through.
  const hoverProps = {
    onPointerEnter: () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current)
      setHover(true)
    },
    onPointerLeave: () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current)
      hoverTimer.current = setTimeout(() => {
        // A menu or popover opened from a row keeps it open.
        if (!panelRef.current?.querySelector('[data-state="open"]')) setHover(false)
      }, 450)
    },
  }
  const faded = running && !hover && !drag

  const shell = (children: ReactNode, pill: boolean) => (
    <div
      ref={panelRef}
      className={cn(
        floatingSurface,
        'pointer-events-auto absolute z-30 flex flex-col bg-overlay/95 backdrop-blur-sm',
        pill ? 'rounded-full' : 'w-[264px]',
        'transition-opacity duration-200',
        drag ? 'cursor-grabbing opacity-90' : faded ? 'opacity-55' : null,
      )}
      style={{ ...placeStyle, ...(drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
      data-testid="sliders-panel"
      data-editor-overlay=""
      data-corner={effective}
      data-compact={playCompact ? '' : undefined}
      role="region"
      aria-label={TUNING}
      // Clicks here never reach the viewport or the game below.
      onPointerDown={(event) => event.stopPropagation()}
      {...hoverProps}
    >
      {children}
      {/* Opened from its pill and lifted over the game's bottom band: the pointer crosses this to reach it without the panel closing. */}
      {hudLift && playCompact ? <div aria-hidden className="absolute inset-x-0 top-full" style={{ height: hudLift }} /> : null}
    </div>
  )

  if (small) {
    // A small pill: still there (and how many), one click opens it, drag it to another corner.
    const count = playCompact ? starred.length : sliders.length
    return shell(
      <button
        type="button"
        className="flex h-7 cursor-grab items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-fg hover:bg-hover/60"
        aria-expanded={false}
        aria-label={`Show ${TUNING} (${count})`}
        title={playCompact ? 'Your starred controls' : 'Drag to another corner'}
        data-testid="sliders-pill"
        onPointerDown={onDragStart}
        onClick={() => {
          if (playCompact) {
            setHover(true)
            return
          }
          useSlidersPanel.getState().setCollapsed(false)
          if (narrow) setNarrowOpen(true)
          if (layersOpen) useLayersStore.getState().setOpen(false)
        }}
      >
        {playCompact ? <Star size={12} strokeWidth={1.75} aria-hidden className="fill-current text-warning" /> : <SlidersHorizontal size={13} strokeWidth={1.75} aria-hidden className="text-fg-subtle" />}
        {TUNING}
        {count ? <span className="font-normal text-fg-subtle tabular-nums">{count}</span> : null}
      </button>,
      true,
    )
  }

  return shell(
    <>
      <div className="flex h-9 shrink-0 cursor-grab items-center gap-0.5 pr-1.5 pl-2" onPointerDown={onDragStart} title="Drag to another corner" data-testid="sliders-header">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 text-left text-xs font-medium text-fg"
          onClick={() => {
            if (playCompact) {
              setHover(false)
              return
            }
            useSlidersPanel.getState().setCollapsed(true)
            setNarrowOpen(false)
          }}
          aria-expanded
          aria-label={`Make ${TUNING} small`}
        >
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
          {TUNING}
          {playCompact ? <span className="font-normal text-fg-subtle">· starred</span> : null}
        </button>
        <span data-no-drag="" className="flex items-center gap-0.5">
          <IconButton label="Ask the AI for a control" icon={Plus} onClick={() => draftAgentRequest(ASK)} data-testid="tuning-ask" />
          <PanelMenu />
          <IconButton label={`Hide ${TUNING}`} icon={X} onClick={() => useSlidersPanel.getState().setOpen(false)} />
        </span>
      </div>
      <div ref={bodyRef} className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2" data-testid="sliders-body">
        {error ? (
          <Problem text={`The ${TUNING} file cannot be read, so these are the last good ones. Ask the AI to fix it. (${error})`} />
        ) : null}
        {!sliders.length ? <EmptyTuning /> : null}
        {groups.map((group, gi) => (
          <GroupBlock key={group.group ?? '_'} name={group.group} first={gi === 0}>
            {group.sliders.map((slider) => (
              <SliderRow key={slider.id} slider={slider} lit={lit.includes(slider.id)} first={sliders[0]?.id === slider.id} last={sliders.at(-1)?.id === slider.id} />
            ))}
          </GroupBlock>
        ))}
      </div>
    </>,
    false,
  )
}

// --- groups --------------------------------------------------------------------------------------

const GROUP_KEY = 'foliage.tuning.group.'

function groupOpen(name: string): boolean {
  try {
    return localStorage.getItem(GROUP_KEY + name) !== 'closed'
  } catch {
    return true
  }
}

/** Opens a group (the AI made a control in it). */
function openGroup(name: string): void {
  try {
    localStorage.removeItem(GROUP_KEY + name)
  } catch {
    // Remembering is a nicety.
  }
  window.dispatchEvent(new CustomEvent('foliage:tuning-group', { detail: name }))
}

/** A group of controls under a sentence-case heading that folds away (remembered per group name). */
function GroupBlock({ name, first, children }: { name: string | null; first: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(() => (name ? groupOpen(name) : true))
  useEffect(() => {
    if (!name) return
    const onOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail === name) setOpen(true)
    }
    window.addEventListener('foliage:tuning-group', onOpen)
    return () => window.removeEventListener('foliage:tuning-group', onOpen)
  }, [name])
  if (!name) return <div className={cn('flex flex-col gap-0.5', !first && 'mt-1.5 border-t border-line pt-1.5')}>{children}</div>
  const toggle = () => {
    const next = !open
    setOpen(next)
    try {
      if (next) localStorage.removeItem(GROUP_KEY + name)
      else localStorage.setItem(GROUP_KEY + name, 'closed')
    } catch {
      // Remembering is a nicety.
    }
  }
  return (
    <div className={cn(!first && 'mt-1.5 border-t border-line pt-1')} data-group={name}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="group/g -mx-0.5 flex h-6 w-[calc(100%+4px)] items-center gap-1 rounded px-0.5 text-left text-[11px] font-medium text-fg-subtle hover:text-fg-muted"
      >
        <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 transition-transform duration-150', open && 'rotate-90')} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </button>
      {open ? <div className="flex flex-col gap-0.5 pb-0.5">{children}</div> : null}
    </div>
  )
}

// --- empty -----------------------------------------------------------------------------------------

function EmptyTuning() {
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  return (
    <div className="flex flex-col gap-2.5 px-0.5 pt-0.5 pb-1" data-testid="tuning-empty">
      <p className="text-xs leading-[18px] text-fg-muted">Sliders, switches and buttons for tuning your game.</p>
      <div className="flex flex-wrap gap-1.5">
        {(flat ? EXAMPLES_2D : EXAMPLES).map((e) => (
          <button
            key={e.label}
            type="button"
            onClick={() => draftAgentRequest(e.ask)}
            className="h-6 rounded-full border border-line bg-raised px-2.5 text-xs text-fg-muted transition-colors hover:border-line-strong hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
          >
            {e.label}
          </button>
        ))}
      </div>
      <Button size="sm" variant="accent" icon={Sparkles} fullWidth onClick={() => draftAgentRequest(ASK)}>
        Ask the AI for a control
      </Button>
    </div>
  )
}

function PanelMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`${TUNING} options`} icon={Ellipsis} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem icon={Sparkles} onSelect={() => draftAgentRequest(ASK)}>
          Ask the AI for a control…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>For game code</DropdownMenuLabel>
        <DropdownMenuItem icon={SlidersHorizontal} onSelect={() => addControl('number', 'New slider')}>
          Add a slider
        </DropdownMenuItem>
        <DropdownMenuItem icon={ToggleRight} onSelect={() => addControl('switch', 'New switch')}>
          Add a switch
        </DropdownMenuItem>
        <DropdownMenuItem icon={MousePointerClick} onSelect={() => addControl('button', 'New button')}>
          Add a button
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>Or right-click any setting › Make a slider for this</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- a row ------------------------------------------------------------------------------------------

function SliderRow({ slider, lit, first, last }: { slider: SliderDef; lit: boolean; first: boolean; last: boolean }) {
  // In the panel's state, not the row's: changing the group moves the row, and the popover follows it.
  const editing = useSlidersPanel((s) => s.editing === slider.id)
  const setEditing = (on: boolean) => {
    const panel = useSlidersPanel.getState()
    if (on) panel.setEditing(slider.id)
    else if (panel.editing === slider.id) panel.setEditing(null)
  }
  const problems = useSlidersStore((s) => s.problems[slider.id]) ?? NONE
  const fights = useSlidersStore((s) => s.fights[slider.id]) ?? NONE
  const gameValue = useSlidersStore((s) => s.gameValues[slider.id])
  // Re-read when the scene's Quality or a terrain changes.
  useSceneStore((s) => s.doc?.environment.quality)
  useTerrainStore((s) => s.docVersion)
  const limit = qualityLimitNote(slider, sliderContext())
  const isButton = slider.kind === 'button'
  const menu = (
    Item: typeof DropdownMenuItem | typeof ContextMenuItem,
    Check: typeof DropdownMenuCheckboxItem | typeof ContextMenuCheckboxItem,
    Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator,
  ) => (
    <>
      <Item icon={Pencil} onSelect={() => setTimeout(() => setEditing(true), 60)}>
        Edit…
      </Item>
      {isButton ? null : (
        <Item icon={RotateCcw} disabled={sliderDefault(slider) === slider.value} onSelect={() => resetSlider(slider.id)}>
          Reset to {valueText({ ...slider, value: sliderDefault(slider), toggle: undefined })}
        </Item>
      )}
      <Check checked={!!slider.inPlay} onCheckedChange={(on) => setSliderInPlay(slider.id, on === true)}>
        Show while playing
      </Check>
      <Separator />
      <Item icon={ArrowUp} disabled={first} onSelect={() => moveSlider(slider.id, -1)}>
        Move up
      </Item>
      <Item icon={ArrowDown} disabled={last} onSelect={() => moveSlider(slider.id, 1)}>
        Move down
      </Item>
      <Separator />
      <Item icon={Trash} onSelect={() => removeSlider(slider.id, false)}>
        Remove
      </Item>
      {isButton || !slider.targets.length ? null : (
        <Item icon={Undo2} onSelect={() => removeSlider(slider.id, true)}>
          Remove and put back how it was
        </Item>
      )}
    </>
  )
  const label = (
    <Tooltip content={slider.description ?? null}>
      <span className="min-w-0 truncate text-xs text-fg-muted">{slider.label}</span>
    </Tooltip>
  )
  const star = slider.inPlay ? (
    <Tooltip content="Shown while playing">
      <Star size={10} strokeWidth={2} aria-label="Shown while playing" className="shrink-0 fill-current text-fg-faint" />
    </Tooltip>
  ) : null
  const more = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={`${slider.label} options`}
          icon={Ellipsis}
          size="sm"
          className="-mr-1 shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{menu(DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuSeparator)}</DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <PopoverAnchor asChild>
            <div
              data-slider-id={slider.id}
              data-kind={slider.kind}
              className={cn(
                'group/row -mx-1 rounded-md px-1 py-1 transition-[background-color,box-shadow] duration-700',
                lit ? 'bg-accent/15 shadow-[inset_0_0_0_1px_var(--color-accent-line)]' : 'hover:bg-hover/50',
              )}
            >
              <RowControl slider={slider} label={label} star={star} more={more} gameValue={gameValue} />
              {problems[0] ? <Problem text={problems[0]} /> : null}
              {fights.map((f) => (
                <Problem key={f} text={f.replace(/^[^:]*:\s*/, '')} title={f} tone="info" />
              ))}
              {limit ? <p className="pt-0.5 text-[11px] leading-4 text-fg-subtle" data-testid="slider-limit">{limit}</p> : null}
            </div>
          </PopoverAnchor>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu(ContextMenuItem, ContextMenuCheckboxItem, ContextMenuSeparator)}</ContextMenuContent>
      </ContextMenu>
      <PopoverContent
        side={useSlidersPanel.getState().corner[1] === 'l' ? 'right' : 'left'}
        align="end"
        sideOffset={10}
        collisionPadding={8}
        className="w-[296px] p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
        // Focus coming back from the menu that opened it is not "leaving" the editor; clicks outside still close it.
        onFocusOutside={(event) => event.preventDefault()}
      >
        {editing ? <SliderEditor id={slider.id} onClose={() => setEditing(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** A small warning (icon and words, never color alone): a target that matches nothing, something fighting the slider. */
function Problem({ text, title, tone = 'warning' }: { text: string; title?: string; tone?: 'warning' | 'info' }) {
  return (
    <p className={cn('flex items-start gap-1 pt-0.5 text-[11px] leading-4', tone === 'warning' ? 'text-warning' : 'text-fg-muted')} title={title ?? text} data-testid="slider-problem">
      <TriangleAlert size={11} strokeWidth={2} aria-hidden className={cn('mt-[2.5px] shrink-0', tone === 'warning' ? 'text-warning' : 'text-warning/80')} />
      <span className="line-clamp-3 min-w-0">{text}</span>
    </p>
  )
}

/** "Set by the game" (game code moved it this run): the row shows the game's value until the user moves it. */
function GameBadge() {
  return (
    <Tooltip content="Set by the game for this run. Move it to take over.">
      <span className="shrink-0">
        <Badge variant="info" size="sm" data-testid="slider-game-value">
          <Gamepad2 size={10} strokeWidth={2} aria-hidden />
          Game
        </Badge>
      </span>
    </Tooltip>
  )
}

interface RowParts {
  slider: SliderDef
  label: ReactNode
  star: ReactNode
  more: ReactNode
  gameValue: SliderValue | undefined
}

function RowControl({ slider, label, star, more, gameValue }: RowParts) {
  const line = (right: ReactNode) => (
    <div className="flex h-6 min-w-0 items-center gap-1.5">
      <span className="flex min-w-0 flex-1 items-center gap-1">
        {label}
        {star}
      </span>
      {gameValue !== undefined ? <GameBadge /> : null}
      {right}
      {more}
    </div>
  )
  switch (slider.kind) {
    case 'switch': {
      const on = (gameValue ?? slider.value) === true
      return line(
        <span className="flex shrink-0 items-center" onPointerUp={() => giveBackFocus()}>
          <Switch checked={on} onCheckedChange={(next) => setValue(slider.id, next)} aria-label={slider.label} />
        </span>,
      )
    }
    case 'color':
      return line(
        <ColorField
          value={String(gameValue ?? slider.value)}
          className="w-[112px] shrink-0"
          aria-label={slider.label}
          onChangeStart={() => beginDrag(slider.id)}
          onChange={(color) => dragTo(slider.id, color)}
          onChangeEnd={() => {
            endDrag(slider.id)
            giveBackFocus()
          }}
          onCommit={(color) => setValue(slider.id, color)}
        />,
      )
    case 'choice': {
      const options = slider.options ?? []
      const value = String(gameValue ?? slider.value)
      const short = options.length <= 3 && options.every((o) => o.length <= 9)
      if (short) {
        return (
          <>
            {line(null)}
            <div className="pt-0.5" onPointerUp={() => giveBackFocus()}>
              <SegmentedControl value={value} onValueChange={(v) => setValue(slider.id, v)} options={options.map((o) => ({ value: o, label: o }))} size="sm" fullWidth aria-label={slider.label} />
            </div>
          </>
        )
      }
      return line(
        <Select
          value={value}
          onValueChange={(v) => {
            setValue(slider.id, v)
            giveBackFocus(60)
          }}
          options={options.map((o) => ({ value: o, label: o }))}
          size="sm"
          className="w-[124px] shrink-0"
          aria-label={slider.label}
        />,
      )
    }
    case 'button':
      return <ButtonControl slider={slider} star={star} more={more} />
    default:
      return <NumberControl slider={slider} line={line} gameValue={gameValue} />
  }
}

function ButtonControl({ slider, star, more }: { slider: SliderDef; star: ReactNode; more: ReactNode }) {
  const playing = usePlayStore((s) => s.status === 'playing' || s.status === 'paused')
  const [pressed, setPressed] = useState(false)
  const button = (
    <Button
      size="sm"
      variant="secondary"
      icon={MousePointerClick}
      fullWidth
      disabled={!playing}
      className={cn('min-w-0 flex-1 transition-transform', pressed && 'scale-[0.98]')}
      aria-label={slider.description ? `${slider.label}: ${slider.description}` : slider.label}
      onClick={() => {
        void pressButton(slider.id)
        setPressed(true)
        setTimeout(() => setPressed(false), 140)
        giveBackFocus()
      }}
    >
      <span className="truncate">{slider.label}</span>
    </Button>
  )
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Tooltip content={playing ? (slider.description ?? null) : 'Works while the game runs: press Play'}>
        {/* A disabled button gets no pointer events: the wrapper shows the tooltip. */}
        <span className="flex min-w-0 flex-1">{button}</span>
      </Tooltip>
      {star}
      {more}
    </div>
  )
}

function NumberControl({ slider, line, gameValue }: { slider: SliderDef; line: (right: ReactNode) => ReactNode; gameValue: SliderValue | undefined }) {
  const [min, max] = sliderRange(slider)
  const shownValue = typeof gameValue === 'number' ? gameValue : typeof slider.value === 'number' ? slider.value : min
  const step = slider.step ?? (max - min) / 1000
  const toggle = slider.toggle
  const off = !!toggle && !toggle.on
  const def = sliderDefault(slider)
  const gradient = trackGradient(slider)
  const right = (
    <>
      <ValueText slider={{ ...slider, value: shownValue }} muted={off} mixed={!off && gameValue === undefined && slider.targets.some((t) => t.from)} />
      {toggle ? (
        <span className="flex shrink-0 items-center" onPointerUp={() => giveBackFocus()}>
          <Switch checked={toggle.on} onCheckedChange={(on) => setSliderOn(slider.id, on)} aria-label={`${slider.label} on`} />
        </span>
      ) : null}
    </>
  )
  return (
    <>
      {line(right)}
      <Slider
        value={shownValue}
        min={min}
        max={max}
        step={step}
        aria-label={slider.label}
        className="h-5"
        dimmed={off}
        marks={typeof def === 'number' && def > min && def < max ? [def] : undefined}
        trackBackground={gradient ?? undefined}
        onReset={() => {
          if (typeof def === 'number') setValue(slider.id, def, `Reset ${slider.label}`)
        }}
        onChangeStart={() => {
          // Moving a switched-off slider turns it on.
          if (off) setSliderOn(slider.id, true)
          beginDrag(slider.id)
        }}
        onChange={(v) => dragTo(slider.id, v)}
        onChangeEnd={() => {
          endDrag(slider.id)
          giveBackFocus()
        }}
        onCommit={(v) => setValue(slider.id, v)}
      />
    </>
  )
}

/** The value; click to type one (Enter sets it, Esc cancels). */
/**
 * The slider's value, click to type one. `mixed`: hand edits made what it sets differ (one enemy's
 * speed typed by hand), so no single number is true: it says "Mixed" (moving it moves each from its
 * own value; a typed value sets them all).
 */
function ValueText({ slider, muted, mixed }: { slider: SliderDef; muted?: boolean; mixed?: boolean }) {
  const [typing, setTyping] = useState<string | null>(null)
  if (typing !== null) {
    return (
      <input
        autoFocus
        data-ui-consume-escape=""
        className="h-5 w-[68px] shrink-0 rounded border border-accent bg-raised px-1 text-right text-xs text-fg tabular-nums outline-none"
        value={typing}
        aria-label={`${slider.label} value`}
        onChange={(event) => setTyping(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={() => {
          const n = Number(typing.replace(',', '.').replace(/[^\d.+\-eE]/g, ''))
          if (typing.trim() && Number.isFinite(n)) setValue(slider.id, n)
          setTyping(null)
          giveBackFocus()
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
      className={cn('h-5 shrink-0 rounded px-1 text-right text-xs tabular-nums hover:bg-hover', muted || mixed ? 'text-fg-subtle' : 'text-fg', mixed && 'italic')}
      title={mixed ? 'Mixed: some of what it sets were changed by hand, so they differ. Moving it moves each from its own value; click to type one value for them all.' : 'Click to type a value'}
      data-testid="slider-value"
      onClick={() => setTyping(mixed ? '' : String(drivenValue({ ...slider, toggle: undefined })))}
    >
      {muted ? 'Off' : mixed ? 'Mixed' : valueText(slider)}
    </button>
  )
}

// --- elsewhere: View menu, toolbar --------------------------------------------------------------------

/** View menu: Tuning (checked while the panel shows). */
export function SlidersMenuItem() {
  const shown = useSlidersPanel((s) => s.open && (s.emptyPinned || useSlidersStore.getState().doc.sliders.length > 0))
  useSlidersStore((s) => s.doc.sliders.length)
  return (
    <DropdownMenuCheckboxItem checked={shown} onCheckedChange={() => toggleSlidersPanel()} onSelect={(event) => event.preventDefault()} shortcut="Mod+7">
      {TUNING}
    </DropdownMenuCheckboxItem>
  )
}

/** The toolbar's Tuning button: always there; a "+" on it while the project has no controls yet. */
export function SlidersToolbarButton(): ReactNode {
  const count = useSlidersStore((s) => s.doc.sliders.length)
  const connected = useSlidersStore((s) => s.connected)
  const shown = useSlidersPanel((s) => s.open && (s.emptyPinned || count > 0))
  if (!connected) return null
  return (
    <span className="relative flex">
      <IconButton label={shown ? `Hide ${TUNING}` : `Show ${TUNING}`} shortcut="Mod+7" icon={SlidersHorizontal} pressed={shown} onClick={() => toggleSlidersPanel()} data-testid="tuning-toolbar" />
      {count === 0 ? (
        <span aria-hidden className="pointer-events-none absolute -top-0.5 -right-0.5 flex size-3 items-center justify-center rounded-full bg-accent text-[9px] leading-none font-semibold text-accent-fg">
          <Plus size={8} strokeWidth={3} />
        </span>
      ) : null}
    </span>
  )
}
