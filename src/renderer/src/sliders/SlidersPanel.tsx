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
  Globe,
  List,
  MapPin,
  MousePointer2,
  MousePointerClick,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  ToggleRight,
  Trash,
  TriangleAlert,
  Type,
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
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SegmentedControl,
  Slider,
  Switch,
  Tooltip,
  floatingSurface,
  toast,
  useToastsShown,
  Collapse,
  motionMs,
  useMotionRef,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { drivenValue, groupSliders, sliderDefault, sliderRange, type Slider as SliderDef, type SliderValue } from '@shared/sliders/format'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { sceneStore, useSceneStore } from '@/store/scene'
import type { Entity } from '@shared/scene'
import { canNarrow, drivesAny, sliderPlace, widenChoices, widenSubject, type TuningView, type WidenChoice } from '@shared/sliders/views'
import { humanizeBehaviorName } from '@/panels/inspector/behavior-model'
import { placeAvoidingHud, useHudStore, type HudPlacement } from './hud'
import { suggestionsFor, type Suggestion } from './suggest'
import { usePlayStore, playStore } from '@/store/play'
import { isEmptyWorld } from '@shared/scene-ops'
import { focusPlayFrame } from '@/play/frames'
import { beginDrag, dragTo, endDrag, setValue, sliderContext, useSlidersStore } from './store'
import { addControl, makeSliderFor, moveSlider, parseTyped, pressButton, removeSlider, resetSlider, setSliderInPlay, setSliderOn, typeText, typeValue, widenToGame, narrowToHere, viewContext } from './actions'
import { objectFileName, qualityLimitNote, toggleSlidersPanel, trackGradient, useSlidersPanel, valueText, type PanelCorner } from './describe'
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
  const cornerChosen = useSlidersPanel((s) => s.cornerChosen)
  const view = useSlidersPanel((s) => s.view)
  const hasScene = useSceneStore((s) => s.doc !== null)
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const emptyWorld = useSceneStore((s) => isEmptyWorld(s.doc))
  const status = usePlayStore((s) => s.status)
  const playing = status !== 'stopped'
  const running = status === 'playing'
  const [lit, setLit] = useState<string[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const motionPanelRef = useMotionRef(panelRef)
  /** Where it was let go: it glides from there to its corner. */
  const glideFrom = useRef<DOMRect | null>(null)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  // A narrow viewport shows the panel as its pill until it is opened (overlay-zones.ts).
  const viewportWidth = overlayStore((s) => s.width)
  const viewportHeight = overlayStore((s) => s.height)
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
  const lists = useViewLists()
  // Starred controls ("Show while playing"): while the game runs only they show (from both views), as a pill that opens on hover.
  const starred = useMemo(() => sliders.filter((s) => s.inPlay), [sliders])
  const playCompact = running && starred.length > 0
  const shown = worldInFront && connected && hasScene && open && (sliders.length > 0 || emptyPinned || !!error)
  const small = collapsed || (narrow && !narrowOpen) || layersOpen || (playCompact && !hover)

  // Over the running or paused game: the corner (and how far along its side) that covers the least of the game's own HUD.
  const hudBoxes = useHudStore((s) => s.boxes)
  const hudSize = useHudStore((s) => s.size)
  const placed = useRef<HudPlacement | null>(null)
  let hudPlace: HudPlacement | null = null
  if (playing && hudBoxes && hudSize && viewportWidth > 0 && viewportHeight > 0 && !layersOpen) {
    const frame = document.querySelector<HTMLElement>('[data-age-game="play"]')?.getBoundingClientRect()
    const region = panelRef.current?.offsetParent?.getBoundingClientRect()
    const dx = frame && region ? frame.left - region.left : 0
    const dy = frame && region ? frame.top - region.top : 0
    const scale = frame && hudSize.width > 0 ? frame.width / hudSize.width : 1
    const boxes = hudBoxes.map((b) => ({ x: dx + b.x * scale, y: dy + b.y * scale, width: b.width * scale, height: b.height * scale }))
    // Never moves under the pointer (the pill opening on hover keeps its place).
    hudPlace = hover && placed.current ? placed.current : placeAvoidingHud({ view: { width: viewportWidth, height: viewportHeight }, boxes, panel: size, margin: HUD_MARGIN, corner, chosen: cornerChosen, current: placed.current })
  }
  useEffect(() => {
    placed.current = hudPlace
  })
  useEffect(() => {
    if (!playing) placed.current = null
  }, [playing])
  const effective: PanelCorner = hudPlace ? hudPlace.corner : layersOpen ? 'bl' : emptyWorld && !playing && corner[0] === 'b' ? (`t${corner[1]}` as PanelCorner) : corner
  // A move to another corner fades in there (sliding across the game would be more distracting).
  const [arriving, setArriving] = useState(false)
  const lastCorner = useRef(effective)
  useLayoutEffect(() => {
    if (lastCorner.current === effective) return
    lastCorner.current = effective
    if (!playing) return
    setArriving(true)
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setArriving(false)))
    return () => cancelAnimationFrame(frame)
  }, [effective, playing])
  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const measure = () => setSize((prev) => (prev.width === el.offsetWidth && prev.height === el.offsetHeight ? prev : { width: el.offsetWidth, height: el.offsetHeight }))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  })
  useLayoutEffect(() => {
    const el = panelRef.current
    const from = glideFrom.current
    if (!el || !from || drag) return
    glideFrom.current = null
    const to = el.getBoundingClientRect()
    const duration = motionMs('--motion-open')
    if (duration) el.animate([{ translate: `${from.left - to.left}px ${from.top - to.top}px` }, { translate: '0 0' }], { duration, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  }, [drag])
  useEffect(() => {
    occupySliders(shown ? { corner: effective, width: size.width, height: size.height } : null)
    return () => occupySliders(null)
  }, [shown, effective, size.width, size.height])
  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
  }, [])

  // The AI made or changed controls: show them (in the view they belong to) and light them up once (focus stays where it is).
  useEffect(() => {
    if (!reveal || Date.now() - reveal.at > 5000) return
    const panel = useSlidersPanel.getState()
    panel.setOpen(true)
    if (panel.collapsed) panel.setCollapsed(false)
    // Shown in the view it belongs to: Here keeps a control that drives what is selected.
    const first = sliders.find((s) => s.id === reveal.ids[0])
    if (first) {
      const ctx = viewContext()
      const place = sliderPlace(first, ctx)
      if (panel.view === 'here' && place.view !== 'here' && !drivesAny(first, sceneStore.getState().selection, ctx)) panel.setView('game')
      else if (panel.view === 'game' && place.view === 'here') panel.setView('here')
    }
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
  // Over the game it goes where the game's HUD is not (hud.ts).
  const z = zones.sliders
  const margin = 12
  const top = effective[0] === 't'
  const left = effective[1] === 'l'
  // Toasts are the window's, bottom right: step over them when this corner is that corner.
  const region = panelRef.current?.offsetParent?.getBoundingClientRect()
  const overToasts = toasts > 0 && !top && !left && !!region && region.right > window.innerWidth - 340 && region.bottom > window.innerHeight - 120
  const toastLift = overToasts ? (document.querySelector('section[aria-label=Notifications]')?.getBoundingClientRect().height ?? 0) + 8 : 0
  // While the game runs and its HUD is not known, games keep their hints and bars along the bottom: opened in a
  // bottom corner (from its pill on hover too), the panel stands above that band instead of over it.
  const hudLift = running && !hudPlace && !top && !small ? Math.round(Math.min(120, Math.max(64, (region?.height ?? 600) * 0.14))) : 0
  const lift = Math.max(toastLift, hudLift)
  const placeStyle: React.CSSProperties = hudPlace
    ? {
        top: top ? HUD_MARGIN + hudPlace.offset : undefined,
        bottom: top ? undefined : HUD_MARGIN + Math.max(hudPlace.offset, toastLift),
        left: left ? HUD_MARGIN : undefined,
        right: left ? undefined : HUD_MARGIN,
        maxWidth: z.maxWidth,
        ...(small ? {} : { maxHeight: Math.max(120, viewportHeight - 2 * HUD_MARGIN - Math.max(hudPlace.offset, toastLift)) }),
      }
    : {
        top: top ? (z.top ?? margin) : undefined,
        bottom: top ? undefined : (z.bottom ?? margin) + lift,
        left: left ? (z.left ?? margin) : undefined,
        right: left ? undefined : (z.right ?? margin),
        maxWidth: z.maxWidth,
        ...(small ? {} : { maxHeight: Math.max(120, Math.min(playing ? 9999 : 620, z.maxHeight - lift)) }),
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
      if (moved) glideFrom.current = panel.getBoundingClientRect()
      setDrag(null)
      if (!moved) return
      const r = region.getBoundingClientRect()
      const next = `${e.clientY < r.top + r.height / 2 ? 't' : 'b'}${e.clientX < r.left + r.width / 2 ? 'l' : 'r'}` as PanelCorner
      placed.current = null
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
      // Small and whole are two things that grow out of the same corner. Over the running game they stay one
      // element (its pill opens under the pointer, which must not leave it).
      key={playCompact ? 'play' : pill ? 'pill' : 'panel'}
      ref={motionPanelRef}
      data-motion="corner"
      className={cn(
        floatingSurface,
        'pointer-events-auto absolute z-30 flex flex-col bg-overlay/95 backdrop-blur-sm',
        pill ? 'rounded-full' : 'w-[264px]',
        hudPlace && !drag ? 'transition-[opacity,top,bottom] duration-300 ease-out' : 'transition-opacity duration-200',
        drag ? 'cursor-grabbing opacity-90' : arriving ? 'opacity-0' : faded ? 'opacity-55' : null,
      )}
      style={{ ...placeStyle, transformOrigin: `${top ? 'top' : 'bottom'} ${left ? 'left' : 'right'}`, ...(drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
      data-testid="sliders-panel"
      data-editor-overlay=""
      data-corner={effective}
      data-hud-offset={hudPlace ? hudPlace.offset : undefined}
      data-compact={playCompact ? '' : undefined}
      data-view={view}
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

  const row = (slider: SliderDef, list: readonly SliderDef[], i: number, wide = false) => (
    <SliderRow key={slider.id} slider={slider} lit={lit.includes(slider.id)} first={i === 0} last={i === list.length - 1} wide={wide} />
  )
  const grouped = (list: SliderDef[], wideIds?: ReadonlySet<string>) =>
    groupSliders(list).map((group, gi) => (
      <GroupBlock key={group.group ?? '_'} name={group.group} first={gi === 0}>
        {group.sliders.map((slider) => row(slider, sliders, sliders.indexOf(slider), wideIds?.has(slider.id)))}
      </GroupBlock>
    ))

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
          <IconButton label="Ask the AI for a control" icon={Plus} onClick={() => draftAgentRequest(askFor(view, lists.subject))} data-testid="tuning-ask" />
          <PanelMenu />
          <IconButton label={`Hide ${TUNING}`} icon={X} onClick={() => useSlidersPanel.getState().setOpen(false)} />
        </span>
      </div>
      {playCompact ? null : <ViewSwitch view={view} dot={view === 'game' && lists.selectionHas} />}
      <div ref={bodyRef} className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2" data-testid="sliders-body">
        {error ? (
          <Problem text={`The ${TUNING} file cannot be read, so these are the last good ones. Ask the AI to fix it. (${error})`} />
        ) : null}
        <div key={playCompact ? 'starred' : view} className="ui-swap">
        {playCompact ? (
          groups.map((group, gi) => (
            <GroupBlock key={group.group ?? '_'} name={group.group} first={gi === 0}>
              {group.sliders.map((slider) => row(slider, sliders, sliders.indexOf(slider)))}
            </GroupBlock>
          ))
        ) : view === 'game' ? (
          <GameBody lists={lists} grouped={grouped} empty={!sliders.length} />
        ) : (
          <HereBody lists={lists} grouped={grouped} lit={lit} />
        )}
        </div>
      </div>
    </>,
    false,
  )
}

/** Distance from the view's edges over the game. */
const HUD_MARGIN = 12

// --- the two views ----------------------------------------------------------------------------------

interface ViewLists {
  /** Controls that reach the whole game (and those of other scenes, listed apart). */
  game: SliderDef[]
  other: SliderDef[]
  /** This scene's controls. */
  here: SliderDef[]
  /** With something selected: the controls that drive it (game-wide ones too), the selected object, suggestions. */
  selected: SliderDef[]
  subject: Entity | null
  suggestions: Suggestion[]
  /** The selection has controls or suggestions (the dot on Here). */
  selectionHas: boolean
}

function useViewLists(): ViewLists {
  const sliders = useSlidersStore((s) => s.doc)
  const doc = useSceneStore((s) => s.doc)
  const path = useSceneStore((s) => s.path)
  const selection = useSceneStore((s) => s.selection)
  const behaviors = usePlayStore((s) => s.behaviors)
  return useMemo(() => {
    const ctx = { scenePath: path, doc }
    const game: SliderDef[] = []
    const other: SliderDef[] = []
    const here: SliderDef[] = []
    for (const s of sliders.sliders) {
      const place = sliderPlace(s, ctx)
      if (place.view === 'game') game.push(s)
      else if (place.view === 'here') here.push(s)
      else other.push(s)
    }
    const inScene = selection.filter((id) => doc?.entities.some((e) => e.id === id))
    const selected = inScene.length ? sliders.sliders.filter((s) => drivesAny(s, inScene, ctx)) : []
    const subjectId = inScene.at(-1)
    const subject = (subjectId && doc?.entities.find((e) => e.id === subjectId)) || null
    const suggestions = subject && doc ? suggestionsFor(subject, doc, path, behaviors, sliders) : []
    return { game, other, here, selected, subject, suggestions, selectionHas: selected.length > 0 || suggestions.length > 0 }
  }, [sliders, doc, path, selection, behaviors])
}

function askFor(view: TuningView, subject: Entity | null): string {
  if (view === 'here' && subject) return `Make me a Tuning control for ${subject.name || subject.id} (${subject.id}) that `
  return ASK
}

/** Game | Here. Remembered; selecting something never switches it (a dot on Here says it has something). Rows dragged onto the other one move there. */
function ViewSwitch({ view, dot }: { view: TuningView; dot: boolean }) {
  const target = useSlidersPanel((s) => s.dropTarget)
  return (
    <div className="shrink-0 px-2 pb-1.5" data-no-drag="" data-testid="tuning-views">
      <SegmentedControl<TuningView>
        value={view}
        onValueChange={(v) => useSlidersPanel.getState().setView(v)}
        fullWidth
        aria-label="Tuning view"
        className={cn(target && 'ring-1 ring-accent-line')}
        options={[
          {
            value: 'game',
            label: <span className={cn('rounded-sm px-1', target === 'game' && 'bg-accent/25 text-fg')}>Game</span>,
            tooltip: 'Controls for the whole game: every scene, screen filters, buttons',
          },
          {
            value: 'here',
            label: (
              <span className={cn('rounded-sm px-1', target === 'here' && 'bg-accent/25 text-fg')}>
                Here
                {dot ? <span aria-label="Has controls for what is selected" data-testid="tuning-here-dot" className="ml-1 inline-block size-1.5 rounded-full bg-accent align-[2px]" /> : null}
              </span>
            ),
            tooltip: 'What is selected, and this scene',
          },
        ]}
      />
    </div>
  )
}

function GameBody({ lists, grouped, empty }: { lists: ViewLists; grouped: (list: SliderDef[]) => ReactNode; empty: boolean }) {
  if (empty) return <EmptyTuning />
  return (
    <>
      {lists.game.length ? (
        grouped(lists.game)
      ) : (
        <p className="px-0.5 pt-0.5 pb-1 text-xs leading-[18px] text-fg-muted" data-testid="tuning-game-empty">
          Nothing for the whole game yet. A control's menu › Use across the game moves one here.
        </p>
      )}
      {lists.other.length ? (
        <GroupBlock name="Other scenes" first={!lists.game.length}>
          {lists.other.map((s) => (
            <SliderRow key={s.id} slider={s} lit={false} first={false} last={false} />
          ))}
        </GroupBlock>
      ) : null}
    </>
  )
}

function HereBody({ lists, grouped, lit }: { lists: ViewLists; grouped: (list: SliderDef[]) => ReactNode; lit: readonly string[] }) {
  const subject = lists.subject
  const all = useSlidersStore((x) => x.doc.sliders)
  const name = subject ? subject.name || subject.id : ''
  const wide = useMemo(() => new Set(lists.selected.filter((s) => !lists.here.includes(s)).map((s) => s.id)), [lists])
  const rest = lists.here.filter((s) => !lists.selected.includes(s))
  if (!subject) {
    return (
      <>
        {lists.here.length ? grouped(lists.here) : null}
        <p className={cn('px-0.5 text-xs leading-[18px] text-fg-muted', lists.here.length ? 'mt-1.5 border-t border-line pt-1.5' : 'pt-0.5')} data-testid="tuning-here-hint">
          {lists.here.length ? 'Select something to tune it.' : 'This scene has no controls of its own. Select something to see what it can tune.'}
        </p>
      </>
    )
  }
  return (
    <>
      <div className="flex h-6 items-center gap-1 px-0.5 text-[11px] font-medium text-fg-subtle" data-testid="tuning-here-subject">
        <MousePointer2 size={11} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate">{name}</span>
      </div>
      {/* Its controls in one plain list (group headings like "Player" would only repeat what is selected). */}
      {lists.selected.length ? (
        <div className="flex flex-col gap-0.5">
          {lists.selected.map((s) => (
            <SliderRow key={s.id} slider={s} lit={lit.includes(s.id)} first={all[0]?.id === s.id} last={all.at(-1)?.id === s.id} wide={wide.has(s.id)} />
          ))}
        </div>
      ) : null}
      {lists.suggestions.length ? (
        <div className={cn('flex flex-col gap-0.5', lists.selected.length && 'mt-1.5 border-t border-line pt-1.5')} data-testid="tuning-suggestions">
          {lists.suggestions.map((s) => (
            <SuggestionRow key={s.key} suggestion={s} />
          ))}
        </div>
      ) : null}
      {!lists.selected.length && !lists.suggestions.length ? <p className="px-0.5 pb-1 text-xs leading-[18px] text-fg-muted">Nothing here to suggest.</p> : null}
      <Button
        size="sm"
        variant="accent"
        icon={Sparkles}
        fullWidth
        className="mt-1.5"
        data-testid="tuning-ask-subject"
        onClick={() => draftAgentRequest(askFor('here', subject))}
      >
        <span className="truncate">Ask AI for a control for {name}</span>
      </Button>
      {rest.length ? (
        <GroupBlock name="This scene" first={false}>
          {rest.map((s) => (
            <SliderRow key={s.id} slider={s} lit={false} first={false} last={false} />
          ))}
        </GroupBlock>
      ) : null}
    </>
  )
}

const KIND_ICONS: Record<Suggestion['kind'], typeof SlidersHorizontal> = { slider: SlidersHorizontal, switch: ToggleRight, choice: List, color: Palette, text: Type }

/** One suggestion: what it is, and a plain "Add to Tuning". */
function SuggestionRow({ suggestion }: { suggestion: Suggestion }) {
  const [busy, setBusy] = useState(false)
  const Icon = KIND_ICONS[suggestion.kind]
  return (
    <div className="group/s -mx-1 flex h-7 items-center gap-1.5 rounded-md px-1 hover:bg-hover/50" data-suggestion={suggestion.key}>
      <Icon size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-faint" />
      <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{suggestion.label}</span>
      <Button
        size="sm"
        variant="ghost"
        icon={Plus}
        loading={busy}
        className="shrink-0"
        aria-label={`Add ${suggestion.label} to Tuning`}
        onClick={() => {
          setBusy(true)
          void makeSliderFor(suggestion.address, suggestion.options).finally(() => setBusy(false))
          giveBackFocus()
        }}
      >
        Add to Tuning
      </Button>
    </div>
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
      <Collapse open={open} contentClassName="flex flex-col gap-0.5 pb-0.5">
        {children}
      </Collapse>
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

/**
 * Dragging a row's name onto the other view (Game | Here) moves it there, as its menu's "Use across
 * the game" / "Only here" do. A pointer drag (a small chip follows), so it works over the game too.
 */
function startRowDrag(event: React.PointerEvent<HTMLElement>, slider: SliderDef, from: TuningView | null, onWiden: () => void): void {
  if (event.button !== 0 || !from) return
  const x0 = event.clientX
  const y0 = event.clientY
  const target = event.currentTarget
  let chip: HTMLDivElement | null = null
  const over = (x: number, y: number): TuningView | null => {
    const box = document.querySelector('[data-testid="tuning-views"]')?.getBoundingClientRect()
    if (!box || x < box.left || x > box.right || y < box.top - 8 || y > box.bottom + 8) return null
    return x < box.left + box.width / 2 ? 'game' : 'here'
  }
  const move = (e: PointerEvent) => {
    if (!chip) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return
      target.setPointerCapture?.(e.pointerId)
      chip = document.createElement('div')
      chip.textContent = slider.label
      chip.className = 'pointer-events-none fixed z-[100] max-w-48 truncate rounded-full border border-line-strong bg-overlay px-2.5 py-0.5 text-xs text-fg shadow-popover'
      document.body.appendChild(chip)
    }
    chip.style.left = `${e.clientX + 10}px`
    chip.style.top = `${e.clientY + 6}px`
    const to = over(e.clientX, e.clientY)
    useSlidersPanel.getState().setDropTarget(to && to !== from ? to : null)
  }
  const up = (e: PointerEvent) => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
    useSlidersPanel.getState().setDropTarget(null)
    if (!chip) return
    chip.remove()
    target.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true })
    const to = e.type === 'pointerup' ? over(e.clientX, e.clientY) : null
    if (!to || to === from) return
    if (to === 'game') onWiden()
    else if (!narrowToHere(slider.id, sceneStore.getState().selection)) toast.info(`${slider.label} cannot be only here`, { description: 'It drives files that every scene uses (a screen filter, a material).' })
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}

/** "Use across the game": one answer applies at once; several ask which (WidenQuestion). */
function startWiden(slider: SliderDef): void {
  const choices = widenChoices(slider, viewContext())
  if (!choices.length) {
    toast.info(`${slider.label} has nothing to use across the game`)
    return
  }
  if (choices.length === 1) {
    if (widenToGame(slider.id, choices[0]!)) toast(`${slider.label} now works in every scene`)
    return
  }
  setTimeout(() => useSlidersPanel.getState().setWidening(slider.id), 60)
}

function SliderRow({ slider, lit, first, last, wide = false }: { slider: SliderDef; lit: boolean; first: boolean; last: boolean; wide?: boolean }) {
  // In the panel's state, not the row's: changing the group moves the row, and the popover follows it.
  const editing = useSlidersPanel((s) => s.editing === slider.id)
  const widening = useSlidersPanel((s) => s.widening === slider.id)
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
  // Which view it belongs to (the scene's objects and path decide).
  const doc = useSceneStore((s) => s.doc)
  const path = useSceneStore((s) => s.path)
  const place = useMemo(() => sliderPlace(slider, { scenePath: path, doc }).view, [slider, path, doc])
  const narrowable = useMemo(() => place === 'game' && canNarrow(slider, { scenePath: path, doc }), [slider, place, path, doc])
  const widenable = place !== 'game' && slider.targets.length > 0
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
      {isButton || slider.kind === 'text' ? null : (
        <Item icon={RotateCcw} disabled={sliderDefault(slider) === slider.value} onSelect={() => resetSlider(slider.id)}>
          Reset to {valueText({ ...slider, value: sliderDefault(slider), toggle: undefined })}
        </Item>
      )}
      <Check checked={!!slider.inPlay} onCheckedChange={(on) => setSliderInPlay(slider.id, on === true)}>
        Show while playing
      </Check>
      {widenable || narrowable ? <Separator /> : null}
      {widenable ? (
        <Item icon={Globe} onSelect={() => startWiden(slider)} data-testid="tuning-widen">
          Use across the game…
        </Item>
      ) : null}
      {narrowable ? (
        <Item icon={MapPin} onSelect={() => narrowToHere(slider.id, sceneStore.getState().selection)} data-testid="tuning-narrow">
          Only here
        </Item>
      ) : null}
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
  const view: TuningView | null = place === 'here' ? 'here' : place === 'game' ? 'game' : null
  const label = (
    <Tooltip content={slider.description ?? null}>
      <span
        className={cn('min-w-0 truncate text-xs text-fg-muted', (widenable || narrowable) && 'cursor-grab active:cursor-grabbing')}
        onPointerDown={widenable || narrowable ? (event) => startRowDrag(event, slider, view, () => startWiden(slider)) : undefined}
        data-testid="slider-label"
      >
        {slider.label}
      </span>
    </Tooltip>
  )
  const marks = (
    <>
      {wide ? (
        <Tooltip content="Works across the game (in the Game view)">
          <Globe size={10} strokeWidth={2} aria-label="Works across the game" className="shrink-0 text-fg-faint" />
        </Tooltip>
      ) : null}
      {slider.inPlay ? (
        <Tooltip content="Shown while playing">
          <Star size={10} strokeWidth={2} aria-label="Shown while playing" className="shrink-0 fill-current text-fg-faint" />
        </Tooltip>
      ) : null}
    </>
  )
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
  const side = useSlidersPanel.getState().corner[1] === 'l' ? 'right' : 'left'
  return (
    <Popover
      open={editing || widening}
      onOpenChange={(on) => {
        if (on) return
        setEditing(false)
        if (useSlidersPanel.getState().widening === slider.id) useSlidersPanel.getState().setWidening(null)
      }}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <PopoverAnchor asChild>
            <div
              data-slider-id={slider.id}
              data-kind={slider.kind}
              data-view={place}
              className={cn(
                'group/row -mx-1 rounded-md px-1 py-1 transition-[background-color,box-shadow] duration-700',
                lit ? 'bg-accent/15 shadow-[inset_0_0_0_1px_var(--color-accent-line)]' : 'hover:bg-hover/50',
              )}
            >
              <RowControl slider={slider} label={label} star={marks} more={more} gameValue={gameValue} />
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
        side={side}
        align={widening ? 'start' : 'end'}
        sideOffset={10}
        collisionPadding={8}
        className={widening ? 'w-[264px] p-0' : 'w-[296px] p-0'}
        onOpenAutoFocus={(event) => {
          // The question takes the keyboard (Tab and Enter answer it); the editor leaves focus where it was.
          if (!widening) event.preventDefault()
        }}
        // Focus coming back from the menu that opened it is not "leaving" the editor; clicks outside still close it.
        onFocusOutside={(event) => event.preventDefault()}
      >
        {widening ? <WidenQuestion slider={slider} onDone={() => useSlidersPanel.getState().setWidening(null)} /> : editing ? <SliderEditor id={slider.id} onClose={() => setEditing(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** The words for one answer to "use it across the game for…?". */
function choiceWords(choice: WidenChoice): { label: string; hint: string } {
  const here = (n: number) => `${n} in this scene`
  switch (choice.kind) {
    case 'copies':
      return { label: `Every ${objectFileName(choice.file)}`, hint: `Copies of the same reusable object · ${here(choice.count)}` }
    case 'behavior':
      return { label: `Everything with ${humanizeBehaviorName(choice.name)}`, hint: here(choice.count) }
    case 'tag':
      return { label: `Everything tagged ${choice.tag}`, hint: here(choice.count) }
    case 'all':
      return { label: `Every ${COMPONENT_WORDS[choice.component] ?? choice.component}`, hint: here(choice.count) }
    case 'scenes':
      return { label: 'In every scene', hint: 'The same setting in each scene' }
  }
}

const COMPONENT_WORDS: Record<string, string> = { light: 'light', mesh: 'shape', sprite: 'sprite', model: 'model', camera: 'camera', body: 'physics body', collider: 'collider' }

/** "Use Run speed across the game for…": only the answers that make sense for what it drives. One click applies (one undo step). */
function WidenQuestion({ slider, onDone }: { slider: SliderDef; onDone: () => void }) {
  const ctx = viewContext()
  const choices = widenChoices(slider, ctx)
  const subject = widenSubjectName(slider)
  const item = 'flex w-full min-w-0 flex-col items-start rounded-sm px-2 py-1 text-left outline-none hover:bg-active focus-visible:bg-active'
  return (
    <div className="flex flex-col p-1" data-testid="tuning-widen-question">
      <div className="px-2 pt-1.5 pb-1">
        <p className="text-xs leading-[18px] font-medium text-fg">Use {slider.label} across the game</p>
        <p className="text-[11px] leading-4 text-fg-subtle">For which, in every scene? Its value stays.</p>
      </div>
      {subject ? (
        <button type="button" className={item} onClick={onDone} data-choice="keep">
          <span className="flex w-full items-center gap-1.5 text-xs text-fg-muted">
            <span className="size-1.5 shrink-0 rounded-full bg-fg-subtle" aria-hidden />
            <span className="min-w-0 truncate">This {subject} only</span>
            <span className="ml-auto shrink-0 text-[11px] text-fg-faint">now</span>
          </span>
        </button>
      ) : null}
      {choices.map((choice) => {
        const words = choiceWords(choice)
        const key = choice.kind === 'copies' ? choice.file : choice.kind === 'behavior' ? choice.name : choice.kind === 'tag' ? choice.tag : choice.kind === 'all' ? choice.component : ''
        return (
          <button
            key={`${choice.kind}:${key}`}
            type="button"
            className={item}
            data-choice={`${choice.kind}:${key}`}
            onClick={() => {
              onDone()
              widenToGame(slider.id, choice)
            }}
          >
            <span className="flex w-full items-center gap-1.5 text-xs text-fg">
              <span className="size-1.5 shrink-0 rounded-full border border-fg-subtle" aria-hidden />
              <span className="min-w-0 truncate">{words.label}</span>
            </span>
            <span className="pl-3 text-[11px] leading-4 text-fg-subtle">{words.hint}</span>
          </button>
        )
      })}
    </div>
  )
}

function widenSubjectName(slider: SliderDef): string | null {
  const e = widenSubject(slider, viewContext())
  return e ? e.name || e.id : null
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
    case 'text':
      return (
        <>
          {line(null)}
          <TextControl slider={slider} gameValue={gameValue} />
        </>
      )
    case 'button':
      return <ButtonControl slider={slider} star={star} more={more} />
    default:
      return <NumberControl slider={slider} line={line} gameValue={gameValue} />
  }
}

/** A text control: its words in a field (Enter or leaving it sets them, Esc puts them back). */
function TextControl({ slider, gameValue }: { slider: SliderDef; gameValue: SliderValue | undefined }) {
  const value = String(gameValue ?? slider.value)
  const [draft, setDraft] = useState<string | null>(null)
  // Enter sets the words right away (a blur may follow, or not); then the field shows them again.
  const done = useRef(false)
  const keep = () => {
    if (draft === null || done.current) return
    done.current = true
    if (draft !== value) typeText(slider.id, draft)
    setDraft(null)
    giveBackFocus()
  }
  return (
    <div className="pt-0.5">
      <Input
        size="sm"
        value={draft ?? value}
        placeholder="Empty"
        aria-label={slider.label}
        data-ui-consume-escape={draft !== null ? '' : undefined}
        onChange={(event) => {
          done.current = false
          setDraft(event.target.value)
        }}
        onBlur={keep}
        onKeyDown={(event) => {
          if (event.key === 'Enter') keep()
          else if (event.key === 'Escape' && draft !== null) {
            event.stopPropagation()
            setDraft(null)
          }
        }}
      />
    </div>
  )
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
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 3200)
    return () => clearTimeout(timer)
  }, [note])
  const right = (
    <>
      <ValueText slider={{ ...slider, value: shownValue }} muted={off} mixed={!off && gameValue === undefined && slider.targets.some((t) => t.from)} onNote={setNote} />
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
      {note ? (
        <p className="text-[11px] leading-4 text-fg-subtle" data-testid="slider-range-note">
          {note}
        </p>
      ) : null}
    </>
  )
}

/** Nudges in a quick burst (arrow keys, the wheel) are one undo step: it ends this long after the last. */
const NUDGE_SETTLE_MS = 600

/**
 * The slider's value, which is also a small field: it looks like one under the pointer or with
 * focus; click it or press Enter to type ("7", "7 m/s"); arrow keys and the wheel nudge it while it
 * has focus (Shift: ten steps). A typed value past the ends widens the range to hold it (the row
 * says so for a moment). `mixed`: hand edits made what it sets differ (one enemy's speed typed by
 * hand), so no single number is true: it says "Mixed" (moving it moves each from its own value; a
 * typed value sets them all).
 */
function ValueText({ slider, muted, mixed, onNote }: { slider: SliderDef; muted?: boolean; mixed?: boolean; onNote?: (note: string) => void }) {
  const [typing, setTyping] = useState<string | null>(null)
  const closing = useRef(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [min, max] = sliderRange(slider)
  const step = slider.step ?? (max - min) / 100
  const nudge = (direction: number, big: boolean) => {
    const current = findSliderValue(slider.id)
    if (typeof current !== 'number') return
    if (!settle.current) beginDrag(slider.id)
    else clearTimeout(settle.current)
    dragTo(slider.id, current + direction * step * (big ? 10 : 1))
    settle.current = setTimeout(() => {
      settle.current = null
      endDrag(slider.id)
    }, NUDGE_SETTLE_MS)
  }
  useEffect(() => {
    const el = buttonRef.current
    if (!el) return
    // The wheel nudges only while the value has focus (scrolling the panel stays scrolling).
    const wheel = (event: WheelEvent) => {
      if (document.activeElement !== el || !event.deltaY) return
      event.preventDefault()
      nudge(event.deltaY < 0 ? 1 : -1, event.shiftKey)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  useEffect(() => () => {
    if (settle.current) {
      clearTimeout(settle.current)
      endDrag(slider.id)
    }
  }, [slider.id])
  const commit = (text: string) => {
    const n = parseTyped(text)
    if (n === null) return
    const result = typeValue(slider.id, n)
    const unit = slider.unit ? (slider.unit === '°' || slider.unit === '%' || slider.unit === '×' ? slider.unit : ` ${slider.unit}`) : ''
    if (result.widened) onNote?.(`Range is now ${tidyNumber(result.widened[0])}–${tidyNumber(result.widened[1])}${unit}`)
    else if (result.clamped) onNote?.(`Kept inside ${tidyNumber(min)}–${tidyNumber(max)}${unit}: Edit… changes the range`)
  }
  const close = (keep: boolean) => {
    // Once per field: Enter closes it, and the blur that may follow finds it closed.
    if (typing === null || closing.current) return
    closing.current = true
    if (keep && typing.trim()) commit(typing)
    setTyping(null)
    giveBackFocus()
  }
  if (typing !== null) {
    return (
      <input
        ref={selectOnMount}
        data-ui-consume-escape=""
        className="h-5 w-[76px] shrink-0 rounded border border-accent bg-raised px-1 text-right text-xs text-fg tabular-nums outline-none"
        value={typing}
        aria-label={`${slider.label} value`}
        onChange={(event) => setTyping(event.target.value)}
        onBlur={() => close(true)}
        onKeyDown={(event) => {
          // Enter sets it here (not through the blur that follows: the field may be gone by then).
          if (event.key === 'Enter') close(true)
          else if (event.key === 'Escape') {
            event.stopPropagation()
            close(false)
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            // Arrows step the typed number (it is set when the field closes).
            event.preventDefault()
            const n = parseTyped(typing) ?? (typeof slider.value === 'number' ? slider.value : min)
            setTyping(String(tidyNumber(n + (event.key === 'ArrowUp' ? 1 : -1) * step * (event.shiftKey ? 10 : 1))))
          }
        }}
      />
    )
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      className={cn(
        'h-5 min-w-9 shrink-0 rounded border border-transparent px-1 text-right text-xs tabular-nums transition-colors',
        'hover:border-line hover:bg-raised focus-visible:border-accent focus-visible:bg-raised focus-visible:outline-none',
        muted || mixed ? 'text-fg-subtle' : 'text-fg',
        mixed && 'italic',
      )}
      title={mixed ? 'Mixed: some of what it sets were changed by hand, so they differ. Moving it moves each from its own value; click to type one value for them all.' : 'Click to type a value · arrow keys or the wheel nudge it'}
      data-testid="slider-value"
      onClick={() => {
        closing.current = false
        setTyping(mixed ? '' : String(drivenValue({ ...slider, toggle: undefined })))
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
          event.preventDefault()
          nudge(event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1, event.shiftKey)
        }
      }}
    >
      {muted ? 'Off' : mixed ? 'Mixed' : valueText(slider)}
    </button>
  )
}

const tidyNumber = (n: number) => Number(n.toPrecision(6))

/** A field that opens for typing takes the keyboard with its text selected (typing replaces it). */
function selectOnMount(el: HTMLInputElement | null): void {
  if (!el || el.dataset.selected) return
  el.dataset.selected = ''
  el.focus()
  el.select()
}

function findSliderValue(id: string): SliderValue | undefined {
  return useSlidersStore.getState().doc.sliders.find((s) => s.id === id)?.value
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
