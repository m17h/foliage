/**
 * Changing the paused game (BUILD-PLAN 4g): what the person sees and touches
 * while it is paused. The overlay engine (overlay-engine.ts) owns the canvas,
 * the handles and Look around; this adds the parts made of HTML.
 *
 * Editor chrome never covers the game's picture (its HUD and prompts sit at
 * its edges): the edit bar (`PausedToolbar`) and the notes (`PlayToolbarNotes`:
 * "Saved" with Undo, hints, the first-pause tip, F6 when the game pauses
 * itself, Restart) live in the viewport toolbar's row above the game. Over the
 * game there is only what belongs to the pointer: the hover pill, the drop
 * hint, the object menu, the UI handles, and the arrow at the edge pointing to
 * a selection that is out of view.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Camera, Check, ChevronDown, Eye, MousePointerClick, PanelRight, Sparkles, SquareSplitHorizontal, TriangleAlert, Undo2 } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, ICON_STROKE, Kbd, Tooltip, floatingSurface, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { findEntity } from '@shared/scene-ops'
import { runCommand, shortcutOf } from '@/shell/commands'
import { isWorldFocused, layoutStore, toggleWorldFocus, useLayoutStore } from '@/shell/layout-store'
import { editorStore, useEditorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { worldUndoTarget } from '@/terrain/store'
import { hintStore } from '@/world/hint'
import { showAfter, showBefore, useCanCompare, useCompare } from './compare'
import { getPauseEditHandle } from './handle'
import { ObjectMenuItems } from './ObjectMenu'
import { PausedEditOverlay } from './overlay-engine'
import { pauseEditStore, sceneName, usePauseEdit } from './store'
import { UiHandles } from './ui-handles'
import { noteStep } from './session'
import { endUiGesture, uiDocsStore, uiGesturePath } from '@/ui-docs/store'
import { sameUi, uiClickTarget } from './ui-select'
import { nodeLabelOf, uiNodeType } from '@/ui-docs/ui-edit'
import { ArtGuessBody, GuessNoteBody, useArtGuessNote, useTimedNote } from '@/world/ui/GuessNotes'
import { backdropText, backdropWhyText, makeClickable } from './backdrop-note'
import { usePointing } from '@/tags/point/point-mode'
import { tagSelection } from '@/tags/selection'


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
    </>
  )
}

// --- the edit bar: in the viewport toolbar, above the game ------------------------------------------

/** The name of what is selected in the paused game, or null. */
function useSelectedName(): string | null {
  const selection = useSceneStore((s) => s.selection)
  const doc = useSceneStore((s) => s.doc)
  const spawned = usePauseEdit((s) => s.spawned)
  const ui = usePauseEdit((s) => s.ui)
  // A UI document's part by its name ("“to jump” keys"); its drawn words can run together ("Spaceto jump").
  if (ui) return ui.text && ui.kind !== 'node' ? `“${ui.text}”` : ui.label
  if (spawned) return spawned.name
  if (!selection.length) return null
  if (selection.length > 1) return `${selection.length} objects`
  return (doc && findEntity(doc, selection[0]!)?.name) || selection[0]!
}

/**
 * The paused game's state and what is selected, in the viewport toolbar's row (never over the game's
 * picture, whose own HUD sits at its edges): "Paused · Crate ▾ · Ask AI about this · Look around".
 * Continue is the toolbar's own transport button (it says "Continue" while paused).
 */
export function PausedToolbar() {
  const name = useSelectedName()
  const lookAround = usePauseEdit((s) => s.lookAround)
  const unresponsive = usePauseEdit((s) => s.unresponsive)
  const gameScene = usePauseEdit((s) => s.gameScene)
  const openScene = useSceneStore((s) => s.path)
  const inspectorShown = useEditorStore((s) => s.panels.inspector)
  const focused = useLayoutStore((s) => s.focusRestore !== null)
  const otherScene = gameScene && openScene !== gameScene ? gameScene : null
  const showSettings = name !== null && (!inspectorShown || focused)
  // The first-pause tip says the rest beside the transport (room is short in the row).
  const tip = usePauseEdit((s) => s.firstTip)
  // A guess note beside the transport needs the room more than the bar's own hint.
  const guess = usePauseEdit((s) => s.guessShown)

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
      <span className="flex min-w-0 items-center gap-1 text-xs text-fg-muted">
        <span className="truncate">
          The game is in <span className="font-medium text-fg">{sceneName(otherScene)}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => void projectStore.getState().openScene(otherScene)} data-testid="pause-open-scene" className="shrink-0">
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
              className="inline-flex h-6 max-w-40 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs font-medium text-fg transition-colors duration-100 ease-out hover:bg-hover data-[state=open]:bg-active"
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
    middle = (
      <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-fg-muted">
        <MousePointerClick size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-warning" />
        <span className={cn('truncate', guess && 'sr-only')}>
          Click anything<span className={cn(tip ? 'hidden' : 'hidden @min-[1000px]:inline')}> to change it</span>
        </span>
      </span>
    )
  }

  return (
    <div role="group" aria-label="Paused game" data-testid="pause-bar" className="flex min-w-0 items-center gap-1.5 pl-1">
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-warning" data-testid="pause-state">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
        <span className={cn(!lookAround && 'hidden @min-[900px]:inline')}>{lookAround ? 'Your view' : 'Paused'}</span>
      </span>
      <Divider />
      {middle}
      {name && !unresponsive && !otherScene ? (
        <Tooltip content="Ask AI about this: the chat gets exactly what you picked">
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => void tagSelection()} data-testid="pause-ask" className="shrink-0">
            <span className="hidden @min-[900px]:inline">Ask AI</span>
          </Button>
        </Tooltip>
      ) : null}
      {showSettings ? (
        <Tooltip content="Show the inspector with its settings">
          <Button size="sm" variant="ghost" icon={PanelRight} onClick={showInspector} data-testid="pause-show-settings" className="shrink-0" aria-label="Show settings" />
        </Tooltip>
      ) : null}
      <Tooltip content={lookAround ? 'Back to what the game camera shows' : 'Look around with your own camera (right-drag, wheel)'} shortcut="C">
        <Button
          size="sm"
          variant="ghost"
          icon={lookAround ? Camera : Eye}
          onClick={() => getPauseEditHandle()?.setLookAround(!lookAround)}
          data-testid="pause-look"
          aria-pressed={lookAround}
          aria-label={lookAround ? 'Game view' : 'Look around'}
          className={cn('shrink-0', lookAround && 'bg-active text-fg')}
        >
          <span className="hidden @min-[1180px]:inline">{lookAround ? 'Game view' : 'Look around'}</span>
        </Button>
      </Tooltip>
      {unresponsive || otherScene ? null : <CompareButton />}
    </div>
  )
}

/** Held: the game as it was before the changes made since Play; let go: as it is now. Only there once something changed. */
function CompareButton() {
  const can = useCanCompare()
  const before = useCompare((s) => s.before)
  useEffect(() => {
    if (!before) return
    // Let go anywhere, or the window lost the pointer or the keyboard: always back.
    const back = () => showAfter()
    const key = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') back()
    }
    window.addEventListener('pointerup', back)
    window.addEventListener('pointercancel', back)
    window.addEventListener('blur', back)
    window.addEventListener('keyup', key)
    return () => {
      window.removeEventListener('pointerup', back)
      window.removeEventListener('pointercancel', back)
      window.removeEventListener('blur', back)
      window.removeEventListener('keyup', key)
    }
  }, [before])
  // Continue, Stop or another scene while it is held.
  useEffect(() => showAfter, [])
  if (!can && !before) return null
  return (
    <Tooltip content="Hold to see it as it was when you pressed Play">
      <Button
        size="sm"
        variant="ghost"
        icon={SquareSplitHorizontal}
        aria-pressed={before}
        aria-label="Compare with before: hold"
        data-testid="pause-compare"
        className={cn('shrink-0 touch-none', before && 'bg-active text-fg')}
        onPointerDown={(e) => {
          if (e.button === 0) showBefore()
        }}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) showBefore()
        }}
      >
        <span className={cn(!before && 'hidden @min-[1080px]:inline')}>{before ? 'Before' : 'Compare'}</span>
      </Button>
    </Tooltip>
  )
}

function Divider() {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line" />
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
    // Backdrops (the sky, the ground) are clicked through: nothing to name.
    if (!hover || ((!hover.hit || hover.hit.backdrop) && !hover.ui)) {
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
      ref={motionRef} data-motion="pop" className="pointer-events-none absolute z-20 max-w-64 truncate rounded-md border border-line-strong bg-overlay/90 px-2 py-0.5 text-xs whitespace-nowrap text-fg shadow-popover backdrop-blur-sm"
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
      ref={motionRef} data-motion="fade" className={cn(floatingSurface, 'absolute z-20 flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs whitespace-nowrap text-fg backdrop-blur-sm hover:bg-hover')}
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
      ref={motionRef} data-motion="pop" className="pointer-events-none absolute z-20 max-w-80 truncate rounded-md border border-line-strong bg-overlay/95 px-2 py-1 text-xs whitespace-nowrap text-fg shadow-popover"
      style={{ left: hint.x + 16, top: hint.y + 16 }}
      data-testid="pause-drop-hint"
    >
      {hint.text}
    </div>
  )
}

// --- notes in the toolbar: Saved, hints, the first pause, F6, Restart ---------------------------------

/** How long a "Saved" note stays (its timer waits while the pointer is on it). */
const SAVED_MS = 8000

const SEEN_KEY = 'foliage.pauseEdit.seen'
/** The first-pause tip shows on the first pauses (until "Got it", at most this many). */
const SEEN_LIMIT = 3
const PROMPT_KEY = 'foliage.pauseEdit.gamePausePrompt'
/** "Want to change something? Press F6" when the game pauses itself: the first few times. */
const PROMPT_LIMIT = 3

function readCount(key: string, fallback: number): number {
  try {
    return Number(localStorage.getItem(key) ?? '0') || 0
  } catch {
    return fallback
  }
}

function writeCount(key: string, n: number): void {
  try {
    localStorage.setItem(key, String(n))
  } catch {
    // Storage unavailable: shown again next time.
  }
}

/**
 * The toolbar's notes about the game, right of the transport (never over the game's picture): while
 * paused the "Saved" note with Undo, the in-the-moment hint, the first-pause tip; while playing the
 * offer to press F6 when the game opens its own pause menu; "Game code changed · Restart" in both.
 * One at a time, the most useful first.
 */
export function PlayToolbarNotes() {
  const status = usePlayStore((s) => s.status)
  const editing = usePauseEdit((s) => s.editing)
  const saved = usePauseEdit((s) => s.saved)
  const pending = usePauseEdit((s) => s.pendingRestart)
  const gamePaused = usePauseEdit((s) => s.gamePaused)
  const hint = hintStore((s) => s.text)
  const runNote = usePauseEdit((s) => s.runNote)
  const backdropNote = usePauseEdit((s) => s.backdropNote)
  const paused = status === 'paused' && editing
  const savedShown = useSavedNote(paused ? saved : null)
  const runShown = useSavedNote(status === 'playing' ? runNote : null)
  // Guesses shown with one click to change them: a drop's solid or scenery, a click through a backdrop (world/ui/GuessNotes.tsx).
  const artShown = useArtGuessNote()
  const backdropShown = useTimedNote(paused ? backdropNote : null)
  const newest = [savedShown?.note.at ?? -1, paused && artShown ? artShown.note.at : -1, backdropShown?.note.at ?? -1]
  const top = Math.max(...newest)
  const guessOn = top >= 0 && (top === newest[1] || top === newest[2])
  useEffect(() => {
    pauseEditStore.setState({ guessShown: guessOn })
    return () => pauseEditStore.setState({ guessShown: false })
  }, [guessOn])
  const tip = useFirstPauseTip(paused)
  // Pointing for the chat shows its own line here; the notes wait until it is over.
  const pointingNow = usePointing((s) => s.on)
  const prompt = useGamePausePrompt(status === 'playing' && gamePaused)

  let note: ReactNode = null
  if (backdropShown && top === newest[2]) {
    const b = backdropShown.note
    note = (
      <div onPointerEnter={() => backdropShown.hold(true)} onPointerLeave={() => backdropShown.hold(false)} className="min-w-0">
        <Note testId="pause-backdrop">
          <GuessNoteBody text={backdropText(b.hit.name)} why={backdropWhyText(b.why)} action={b.hit.inScene ? 'Make it clickable' : 'Select it'} onAction={() => makeClickable(b)} testId="pause-backdrop" />
        </Note>
      </div>
    )
  } else if (artShown && paused && top === newest[1]) {
    note = (
      <div onPointerEnter={() => artShown.hold(true)} onPointerLeave={() => artShown.hold(false)} className="min-w-0">
        <Note testId="pause-art-guess">
          <ArtGuessBody note={artShown.note} />
        </Note>
      </div>
    )
  } else if (savedShown) note = <SavedNote note={savedShown.note} onHover={savedShown.hold} />
  else if (runShown) {
    // Quiet: the engine already handled it (a behavior that ignored a hand move was started again where it was put).
    note = (
      <div onPointerEnter={() => runShown.hold(true)} onPointerLeave={() => runShown.hold(false)} className="min-w-0">
        <NoteText testId="pause-run-note">
          <span title={runShown.note.text}>{runShown.note.text}</span>
        </NoteText>
      </div>
    )
  } else if (paused && hint) note = <NoteText testId="pause-hint-line">{hint}</NoteText>
  else if (paused && tip.shown) {
    note = (
      <Note testId="pause-first" tone="warning">
        <span className="truncate">Your changes are kept</span>
        <Button size="sm" variant="ghost" onClick={tip.dismiss} data-testid="pause-first-ok" className="shrink-0">
          Got it
        </Button>
      </Note>
    )
  } else if (prompt) {
    note = (
      <Note testId="pause-prompt" tone="warning">
        <span className="truncate">Want to change something?</span>
        <span className="flex shrink-0 items-center gap-1 text-fg-muted">
          Press <Kbd keys={shortcutOf('play.pause') ?? 'F6'} />
        </span>
      </Note>
    )
  }
  if (pointingNow || (!note && !pending)) return null
  return (
    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden" aria-live="polite">
      {note}
      {pending ? <RestartNote /> : null}
    </div>
  )
}

function Note({ children, testId, tone }: { children: ReactNode; testId: string; tone?: 'warning' | 'success' }) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={cn(
        'flex h-6 min-w-0 items-center gap-1.5 rounded-md border pr-0.5 pl-2 text-xs whitespace-nowrap text-fg',
        tone === 'warning' ? 'border-[color-mix(in_srgb,var(--color-warning)_45%,transparent)] bg-warning-soft' : tone === 'success' ? 'border-[color-mix(in_srgb,var(--color-success)_40%,transparent)] bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-panel))]' : 'border-line bg-raised',
      )}
    >
      {children}
    </div>
  )
}

function NoteText({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <span className="min-w-0 truncate px-1 text-xs text-fg-muted" data-testid={testId}>
      {children}
    </span>
  )
}

function SavedNote({ note, onHover }: { note: SavedNoteState; onHover: (on: boolean) => void }) {
  return (
    <div onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)} className="min-w-0">
      <Note testId="pause-saved" tone="success">
        <Check size={13} strokeWidth={2} aria-hidden className="shrink-0 text-success" />
        <span className="truncate" title={note.text}>
          {note.text}
        </span>
        {note.undo ? (
          <Button size="sm" variant="ghost" icon={Undo2} onClick={() => worldUndoTarget().undo()} className="shrink-0" data-testid="pause-saved-undo">
            Undo
          </Button>
        ) : (
          <span className="w-1" />
        )}
      </Note>
    </div>
  )
}

type SavedNoteState = NonNullable<ReturnType<typeof usePauseEdit.getState>['saved']>

/** The "Saved" note shows for 8 s (a newer one replaces it); the time stops while the pointer is on it. */
function useSavedNote(saved: SavedNoteState | null): { note: SavedNoteState; hold: (on: boolean) => void } | null {
  const [shown, setShown] = useState<SavedNoteState | null>(null)
  const [held, setHeld] = useState(false)
  const left = useRef(SAVED_MS)
  useEffect(() => {
    if (!saved) {
      setShown(null)
      return
    }
    setShown(saved)
    left.current = Math.max(0, SAVED_MS - (Date.now() - saved.at))
  }, [saved])
  useEffect(() => {
    if (!shown || held) return
    const started = Date.now()
    const timer = setTimeout(() => setShown(null), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (Date.now() - started))
    }
  }, [shown, held])
  if (!shown) return null
  return { note: shown, hold: setHeld }
}

/** The first-pause tip: on the first pauses (counted once each), until "Got it" or the first thing picked. */
function useFirstPauseTip(paused: boolean): { shown: boolean; dismiss: () => void } {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    pauseEditStore.setState({ firstTip: shown })
    return () => pauseEditStore.setState({ firstTip: false })
  }, [shown])
  const selection = useSceneStore((s) => s.selection.length)
  const picked = usePauseEdit((s) => s.spawned !== null || s.ui !== null)
  useEffect(() => {
    if (!paused) {
      setShown(false)
      return
    }
    const seen = readCount(SEEN_KEY, SEEN_LIMIT)
    if (seen < SEEN_LIMIT) {
      writeCount(SEEN_KEY, seen + 1)
      setShown(true)
    }
  }, [paused])
  // The first thing clicked is the lesson learned.
  useEffect(() => {
    if (shown && (selection > 0 || picked)) setShown(false)
  }, [shown, selection, picked])
  return {
    shown,
    dismiss: () => {
      writeCount(SEEN_KEY, SEEN_LIMIT)
      setShown(false)
    },
  }
}

/** While the game's own pause menu is up (the first few times): "Want to change something? Press F6". */
function useGamePausePrompt(on: boolean): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!on) {
      setShown(false)
      return
    }
    const seen = readCount(PROMPT_KEY, PROMPT_LIMIT)
    if (seen >= PROMPT_LIMIT) return
    writeCount(PROMPT_KEY, seen + 1)
    setShown(true)
  }, [on])
  return shown
}

/** The game's code changed while paused: it keeps the code it started with until a restart. */
function RestartNote() {
  return (
    <Note testId="pause-restart">
      <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden />
      <span className="truncate text-fg-muted">Game code changed</span>
      <Tooltip content="Start again with the new code" shortcut={shortcutOf('play.restart') ?? 'Shift+F5'}>
        <Button size="sm" variant="ghost" onClick={() => runCommand('play.restart')} className="shrink-0">
          Restart
        </Button>
      </Tooltip>
    </Note>
  )
}
