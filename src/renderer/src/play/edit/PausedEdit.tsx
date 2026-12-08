/**
 * Changing the paused game (BUILD-PLAN 4g): what the person sees and touches
 * over the game while it is paused. The overlay engine (overlay-engine.ts)
 * owns the canvas, the handles and Look around; this adds the parts made of
 * HTML: the edit bar (top center), the hover pill, the arrow to a selection
 * that is off screen, the drop hint, the object menu, the "Saved" pill and
 * the first-pause card. Everything floats in the viewport's zones
 * (viewport/overlay-zones.ts) like the editor's own bars, so the Tuning panel
 * and these never overlap.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Camera, Check, ChevronDown, Eye, MousePointerClick, PanelRight, Pause, Play, Sparkles, TriangleAlert, Undo2 } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, ICON_STROKE, Kbd, Tooltip, floatingSurface } from '@/components/ui'
import { cn } from '@/lib/cn'
import { findEntity } from '@shared/scene-ops'
import { runCommand, shortcutOf } from '@/shell/commands'
import { isWorldFocused, layoutStore, toggleWorldFocus, useLayoutStore } from '@/shell/layout-store'
import { editorStore, useEditorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { worldUndoTarget } from '@/terrain/store'
import { EDGE } from '@/viewport/overlay-zones'
import { useOccupyBar, useOccupyBottom, useZones } from '@/viewport/use-zones'
import { hintStore } from '@/world/hint'
import { askAboutSelection } from './actions'
import { getPauseEditHandle } from './handle'
import { ObjectMenuItems } from './ObjectMenu'
import { PausedEditOverlay } from './overlay-engine'
import { sceneName, usePauseEdit } from './store'
import { UiHandles } from './ui-handles'
import { noteStep } from './session'
import { endUiGesture, uiDocsStore, uiGesturePath } from '@/ui-docs/store'
import { sameUi, uiClickTarget } from './ui-select'
import { nodeLabelOf, uiNodeType } from '@/ui-docs/ui-edit'


/** The paused game's overlay: mounted by PlayLayer over the game while it is paused. */
export function PausedEdit() {
  const ref = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const container = ref.current
    if (!container) return
    const engine = new PausedEditOverlay(container, {
      menu: (clientX, clientY) => {
        const rect = container.getBoundingClientRect()
        setMenu({ x: clientX - rect.left, y: clientY - rect.top })
      },
    })
    return () => {
      engine.dispose()
      // Continue or Stop while a UI piece's handle is held: the drag is kept as it is (one step).
      if (uiGesturePath()) endUiGesture()
    }
  }, [])
  // A hand edit of a UI document (a menu or HUD piece placed, sized, retyped): the same short "Saved" note as the scene's.
  useEffect(
    () =>
      uiDocsStore.subscribe((state, previous) => {
        const step = state.past.at(-1)
        if (step && step !== previous.past.at(-1) && state.future.length === 0 && step.stamp !== previous.past.at(-1)?.stamp) noteStep(step.label)
      }),
    [],
  )
  return (
    <>
      <div ref={ref} className="absolute inset-0 z-[15]" data-pause-edit="" data-testid="pause-edit">
        <HoverPill />
        <OffscreenArrow />
        <DropHint />
        <UiHandles />
        <DropdownMenu open={menu !== null} onOpenChange={(open) => !open && setMenu(null)} modal={false}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden className="pointer-events-none absolute size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56" data-testid="pause-menu">
            <ObjectMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <EditBar />
      <BottomStack />
      <LookBadge />
      <FirstPauseCard />
    </>
  )
}

// --- the edit bar -----------------------------------------------------------------------------------

/** The name of what is selected in the paused game, or null. */
function useSelectedName(): string | null {
  const selection = useSceneStore((s) => s.selection)
  const doc = useSceneStore((s) => s.doc)
  const spawned = usePauseEdit((s) => s.spawned)
  const ui = usePauseEdit((s) => s.ui)
  if (ui) return ui.text ? `“${ui.text}”` : ui.label
  if (spawned) return spawned.name
  if (!selection.length) return null
  if (selection.length > 1) return `${selection.length} objects`
  return (doc && findEntity(doc, selection[0]!)?.name) || selection[0]!
}

function Divider() {
  return <span aria-hidden className="h-4 w-px shrink-0 bg-line" />
}

function EditBar() {
  const zones = useZones()
  useOccupyBar('pause-edit', true)
  const name = useSelectedName()
  const lookAround = usePauseEdit((s) => s.lookAround)
  const unresponsive = usePauseEdit((s) => s.unresponsive)
  const gameScene = usePauseEdit((s) => s.gameScene)
  const openScene = useSceneStore((s) => s.path)
  const inspectorShown = useEditorStore((s) => s.panels.inspector)
  const focused = useLayoutStore((s) => s.focusRestore !== null)
  const otherScene = gameScene && openScene !== gameScene ? gameScene : null
  const { bar } = zones
  const compact = bar.compact
  // Never over the piece of the game's UI being changed: the bar goes to the bottom while it is under it.
  const uiBox = usePauseEdit((s) => (s.ui ? (s.uiDrag?.rect ?? s.uiRect) : null))
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [dodge, setDodge] = useState(false)
  useLayoutEffect(() => {
    const el = toolbarRef.current
    const canvas = el?.closest('[data-play-layer]')?.querySelector('[data-pause-edit=canvas]')
    if (!el || !canvas || !uiBox || bar.side !== 'top') return setDodge(false)
    const b = el.getBoundingClientRect()
    const c = canvas.getBoundingClientRect()
    const left = c.left + uiBox.x
    const overlaps = uiBox.y < EDGE + b.height + 10 && left < b.right + 8 && left + uiBox.width > b.left - 8
    setDodge(overlaps)
  }, [uiBox, bar.side, compact])
  // Moved down, it takes its place in the bottom stack (the Saved note and hints go over it).
  useOccupyBottom('pause-bar-down', dodge ? Math.round(toolbarRef.current?.getBoundingClientRect().width ?? 520) : null)
  const place = bar.side === 'top' && !dodge ? { top: EDGE } : { bottom: (dodge ? zones.stack['pause-bar-down'] : zones.stack.bar) ?? EDGE }
  const showSettings = name !== null && (!inspectorShown || focused)

  let middle: ReactNode
  if (unresponsive) {
    middle = (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-warning" data-testid="pause-unresponsive">
        <TriangleAlert size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0" />
        <span className="truncate">The game isn&rsquo;t answering · your changes still save</span>
      </span>
    )
  } else if (otherScene) {
    middle = (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-muted">
        <span className="truncate">
          The game is in <span className="font-medium text-fg">{sceneName(otherScene)}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => void projectStore.getState().openScene(otherScene)} data-testid="pause-open-scene">
          Open it here
        </Button>
      </span>
    )
  } else if (name) {
    middle = (
      <DropdownMenu modal={false}>
        <Tooltip content="What you can do with it">
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid="pause-selected"
              className="inline-flex h-6 max-w-44 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-fg transition-colors duration-100 ease-out hover:bg-hover data-[state=open]:bg-active"
            >
              <span className="truncate">{name}</span>
              <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
            </button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="start" className="min-w-56">
          <ObjectMenuItems />
        </DropdownMenuContent>
      </DropdownMenu>
    )
  } else {
    middle = <span className="truncate text-xs text-fg-muted">{compact ? 'Click anything' : 'Click anything to change it'}</span>
  }

  return (
    <div className="pointer-events-none absolute z-30 flex justify-center" style={{ left: bar.left, right: bar.right, ...place }}>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="Paused game"
        data-testid="pause-bar"
        data-editor-overlay=""
        className={cn(floatingSurface, 'pointer-events-auto flex h-9 max-w-full min-w-0 items-center gap-2 pr-1 pl-2.5 backdrop-blur-sm')}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-warning">
          <Pause size={12} strokeWidth={ICON_STROKE} fill="currentColor" aria-hidden />
          {lookAround ? 'Your view' : 'Paused'}
        </span>
        <Divider />
        {middle}
        {name && !unresponsive && !otherScene ? (
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => void askAboutSelection()} data-testid="pause-ask" className="shrink-0">
            {compact ? 'Ask AI' : 'Ask AI about this'}
          </Button>
        ) : null}
        {showSettings ? (
          <Tooltip content="Show the inspector with its settings">
            <Button size="sm" variant="ghost" icon={PanelRight} onClick={showInspector} data-testid="pause-show-settings" className="shrink-0">
              {compact ? null : 'Show settings'}
            </Button>
          </Tooltip>
        ) : null}
        <Divider />
        <Tooltip content={lookAround ? 'Back to what the game camera shows' : 'Move your own camera around the paused game (right-drag, wheel)'} shortcut="C">
          <Button
            size="sm"
            variant="ghost"
            icon={lookAround ? Camera : Eye}
            onClick={() => getPauseEditHandle()?.setLookAround(!lookAround)}
            data-testid="pause-look"
            aria-pressed={lookAround}
            className="shrink-0"
          >
            {compact ? null : lookAround ? 'Game view' : 'Look around'}
          </Button>
        </Tooltip>
        <Tooltip content="Continue playing" shortcut={shortcutOf('play.pause') ?? 'F6'}>
          <Button size="sm" variant="secondary" icon={Play} onClick={() => runCommand('play.pause')} data-testid="pause-continue" className="shrink-0">
            Continue
          </Button>
        </Tooltip>
      </div>
    </div>
  )
}

function showInspector(): void {
  if (isWorldFocused(layoutStore.getState())) toggleWorldFocus()
  editorStore.getState().setPanelVisible('inspector', true)
}

// --- over the game: hover, off-screen arrow, drop hint ------------------------------------------------

/** "Crate · Shape" next to the pointer, a moment after it stops over something. */
function HoverPill() {
  const hover = usePauseEdit((s) => s.hover)
  const dragging = usePauseEdit((s) => s.dragging)
  const dropping = usePauseEdit((s) => s.dropHint !== null)
  const selection = useSceneStore((s) => s.selection)
  const spawned = usePauseEdit((s) => s.spawned?.id ?? null)
  const ui = usePauseEdit((s) => s.ui)
  const typing = usePauseEdit((s) => s.uiTyping)
  const [shown, setShown] = useState<typeof hover>(null)
  useEffect(() => {
    if (!hover || (!hover.hit && !hover.ui)) {
      setShown(null)
      return
    }
    const timer = setTimeout(() => setShown(hover), 150)
    return () => clearTimeout(timer)
  }, [hover])
  // What is selected already has its name in the edit bar (for the game's UI: what a click there would pick).
  const uiPick = shown?.ui ? uiClickTarget(shown.ui, ui, uiNodeType) : null
  const selected = (shown?.hit && (selection.includes(shown.hit.id) || shown.hit.id === spawned)) || (uiPick && sameUi(uiPick, ui))
  if (!shown || dragging || dropping || selected || typing) return null
  const uiName = uiPick ? (uiPick.doc && uiPick.node ? nodeLabelOf(uiPick.doc, uiPick.node) : null) ?? (uiPick.text && uiPick.kind !== 'node' ? `“${uiPick.text}”` : uiPick.label) : null
  const text = uiName ?? (shown.hit ? `${shown.hit.name} · ${shown.hit.inScene ? shown.hit.kind : 'made while playing'}` : '')
  return (
    <div
      className="pointer-events-none absolute z-20 max-w-64 truncate rounded-md border border-line-strong bg-overlay/90 px-2 py-0.5 text-xs whitespace-nowrap text-fg shadow-popover backdrop-blur-sm"
      style={{ left: shown.at.x + 14, top: shown.at.y + 18 }}
      data-testid="pause-hover"
    >
      {text}
    </div>
  )
}

/** The selection is out of view: an arrow at the edge points to it ("F to look at it"). */
function OffscreenArrow() {
  const offscreen = usePauseEdit((s) => s.offscreen)
  if (!offscreen) return null
  // The pill sits inside the view, on the side the arrow points to (it never runs off the edge).
  const a = offscreen.angle
  const tx = Math.abs(a) < 60 ? '-100%' : Math.abs(a) > 120 ? '0%' : '-50%'
  const ty = a > 30 && a < 150 ? '-100%' : a < -30 && a > -150 ? '0%' : '-50%'
  return (
    <button
      type="button"
      onClick={() => getPauseEditHandle()?.frameSelection()}
      className={cn(floatingSurface, 'absolute z-20 flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs whitespace-nowrap text-fg backdrop-blur-sm hover:bg-hover')}
      style={{ left: offscreen.x, top: offscreen.y, transform: `translate(${tx}, ${ty})` }}
      data-testid="pause-offscreen"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ArrowRight size={13} strokeWidth={2} aria-hidden className="text-accent-hover" style={{ transform: `rotate(${offscreen.angle}deg)` }} />
      <span className="max-w-32 truncate font-medium">{offscreen.name}</span>
      <span className="text-fg-subtle">·</span>
      <Kbd keys="F" />
      <span className="text-fg-muted">to look at it</span>
    </button>
  )
}

function DropHint() {
  const hint = usePauseEdit((s) => s.dropHint)
  if (!hint) return null
  return (
    <div
      className="pointer-events-none absolute z-20 max-w-80 truncate rounded-md border border-line-strong bg-overlay/95 px-2 py-1 text-xs whitespace-nowrap text-fg shadow-popover"
      style={{ left: hint.x + 16, top: hint.y + 16 }}
      data-testid="pause-drop-hint"
    >
      {hint.text}
    </div>
  )
}

/** Look around is on: a badge top right says whose camera draws the picture. */
function LookBadge() {
  const on = usePauseEdit((s) => s.lookAround)
  const zones = useZones()
  if (!on) return null
  // Top right, under the edit bar's row when the bar is on top.
  const top = zones.bar.side === 'top' ? EDGE + 36 + 8 : EDGE
  return (
    <div className="pointer-events-none absolute right-2 z-30 flex h-7 items-center gap-1.5 rounded-full border border-line-strong bg-overlay/90 px-2.5 text-xs text-fg-muted shadow-popover backdrop-blur-sm" style={{ top }} data-testid="pause-look-badge">
      <Camera size={13} strokeWidth={ICON_STROKE} aria-hidden className="text-accent-hover" />
      Your camera
      <span className="text-fg-faint">·</span>
      <Kbd keys="C" />
      game view
    </div>
  )
}

// --- bottom center: Saved, hints ------------------------------------------------------------------------

const SAVED_MS = 2500

function BottomStack() {
  const zones = useZones()
  const saved = usePauseEdit((s) => s.saved)
  const hint = hintStore((s) => s.text)
  const [savedShown, setSavedShown] = useState(false)
  useEffect(() => {
    if (!saved) return
    setSavedShown(true)
    const timer = setTimeout(() => setSavedShown(false), Math.max(0, SAVED_MS - (Date.now() - saved.at)))
    return () => clearTimeout(timer)
  }, [saved])
  const showSaved = savedShown && saved !== null
  useOccupyBottom('pause-saved', showSaved ? 320 : null)
  useOccupyBottom('pause-hint', hint ? 360 : null)
  return (
    <>
      {showSaved && saved ? (
        <div className="pointer-events-none absolute z-30 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: zones.stack['pause-saved'] ?? EDGE }}>
          <div
            role="status"
            className={cn(floatingSurface, 'pointer-events-auto flex h-8 max-w-full min-w-0 items-center gap-2 pr-1 pl-2.5 text-xs text-fg backdrop-blur-sm')}
            data-testid="pause-saved"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Check size={13} strokeWidth={2} aria-hidden className="shrink-0 text-success" />
            <span className="truncate">{saved.text}</span>
            {saved.undo ? (
              <Button size="sm" variant="ghost" icon={Undo2} onClick={() => worldUndoTarget().undo()} className="shrink-0">
                Undo
              </Button>
            ) : (
              <span className="w-1" />
            )}
          </div>
        </div>
      ) : null}
      {hint ? (
        <div className="pointer-events-none absolute z-30 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: (zones.stack['pause-hint'] ?? EDGE) + 6 }}>
          <div className="max-w-full truncate rounded-full border border-line-strong bg-overlay/90 px-3 py-1 text-xs whitespace-nowrap text-fg-muted shadow-popover backdrop-blur-sm" data-testid="pause-hint-line">
            {hint}
          </div>
        </div>
      ) : null}
    </>
  )
}

// --- the first pause ------------------------------------------------------------------------------------

const SEEN_KEY = 'foliage.pauseEdit.seen'
/** The card shows on the first pauses (until "Got it", at most this many). */
const SEEN_LIMIT = 3

function readSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY) ?? '0') || 0
  } catch {
    return SEEN_LIMIT
  }
}

function writeSeen(n: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(n))
  } catch {
    // Storage unavailable: the card shows again next time.
  }
}

/** "Click anything to change it. Your changes are kept." on the first pauses, until "Got it" or the first click. */
function FirstPauseCard() {
  const [shown, setShown] = useState(() => readSeen() < SEEN_LIMIT)
  const selection = useSceneStore((s) => s.selection.length)
  const picked = usePauseEdit((s) => s.spawned !== null || s.ui !== null)
  useEffect(() => {
    if (shown) writeSeen(readSeen() + 1)
    // Counted once per pause.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The first thing clicked is the lesson learned.
  useEffect(() => {
    if (shown && (selection > 0 || picked)) setShown(false)
  }, [shown, selection, picked])
  if (!shown) return null
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
      <div
        role="dialog"
        aria-label="Change things while you play"
        data-testid="pause-first"
        className={cn(floatingSurface, 'pointer-events-auto flex w-[300px] flex-col gap-3 p-4 backdrop-blur-sm')}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--color-warning)_16%,transparent)] text-warning">
            <MousePointerClick size={16} strokeWidth={ICON_STROKE} aria-hidden />
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-fg">Click anything to change it</p>
            <p className="text-xs leading-4 text-fg-muted">
              Move, turn or resize it, change its look, or ask the AI about it. Your changes are kept, and the game goes on from here.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-fg-subtle">
            <Kbd keys={shortcutOf('play.pause') ?? 'F6'} /> continues
          </span>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              writeSeen(SEEN_LIMIT)
              setShown(false)
            }}
            data-testid="pause-first-ok"
          >
            Got it
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The game's code changed while paused: it keeps the code it started with until a restart. Shown in Play and while paused. */
export function RestartPill() {
  const pending = usePauseEdit((s) => s.pendingRestart)
  const zones = useZones()
  useOccupyBottom('pause-restart', pending ? 300 : null)
  if (!pending) return null
  return (
    <div className="pointer-events-none absolute z-30 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: zones.stack['pause-restart'] ?? EDGE }}>
      <div
        role="status"
        className={cn(floatingSurface, 'pointer-events-auto flex h-8 items-center gap-2 pr-1 pl-2.5 text-xs text-fg-muted backdrop-blur-sm')}
        data-testid="pause-restart"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden />
        Game code changed
        <Tooltip content="Start again with the new code" shortcut={shortcutOf('play.restart') ?? 'Shift+F5'}>
          <Button size="sm" variant="ghost" onClick={() => runCommand('play.restart')}>
            Restart
          </Button>
        </Tooltip>
      </div>
    </div>
  )
}
