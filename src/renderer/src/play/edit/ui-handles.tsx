/**
 * The game's own UI in the paused game (G3, design §5): the piece under the
 * pointer gets a faint outline (what a click would select), the selected one
 * an accent outline with its name, a size handle on the corner across from
 * where it grows from, and, for parts of UI documents, a width handle. Its
 * body is dragged from the overlay's canvas (overlay-engine.ts); both go
 * through ui-drag.ts. While dragging, the box follows the pointer at once and
 * magenta guides show where it snapped (Ctrl: no snapping).
 *
 * A piece that can't move or size on its own (a button of a built-in card)
 * shows why, next to it, with "Make this screen my own"; a double-click
 * retypes a piece's words in place.
 */
import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { UiHit, UiRect } from '@shared/play'
import { findNode } from '@shared/ui-doc/format'
import { OWN_FILES } from '@shared/ui-doc/own'
import type { Entity } from '@shared/scene'
import { updateEntity } from '@shared/scene-ops'
import { Button, IconButton, InlineText, floatingSurface, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { holders } from '@/screens-preview/model'
import { sceneStore, useSceneStore } from '@/store/scene'
import { applyUiDoc, loadUiDoc, useUiDocs } from '@/ui-docs/store'
import { canSize, canWiden, editTarget, nodeLabel, sceneInputs, sizeSides, uiNodeType, type UiEditMode } from '@/ui-docs/ui-edit'
import { handleCorner } from '@/ui-docs/box-math'
import type { InsertLine } from '@/ui-docs/reorder'
import { commitLive, useLiveNumbers } from '@/live-numbers/store'
import { noteSaved, pauseEditStore, usePauseEdit, type UiOffer } from './store'
import { beginPausedUiDrag } from './ui-drag'
import { makeOwnInGame } from './own-in-game'
import { sameUi, uiClickTarget } from './ui-select'

/** Snapping guides: the editors' usual magenta, so they never read as a selection. */
const GUIDE = '#ff4d9d'

function HoverBox({ rect }: { rect: UiRect }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute rounded-[2px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-accent)_65%,transparent)]"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      data-testid="pause-ui-hover"
    />
  )
}

/**
 * Where the selected piece's name goes (view px): never over the piece, and never over the parts next
 * to it. A part inside a card or panel (`outer`) gets it beside the whole piece, level with the part
 * (right, else left); a whole piece above it, else below it.
 */
export function labelPlace(name: string, rect: UiRect, outer: UiRect | null, view: { width: number; height: number }): { x: number; y: number; maxWidth: number } {
  const width = Math.min(256, Math.round(name.length * 5.8) + 14)
  const height = 18
  const y = Math.max(4, Math.min(view.height - height - 4, rect.y + rect.height / 2 - height / 2))
  if (outer) {
    if (outer.x + outer.width + 8 + width <= view.width - 4) return { x: outer.x + outer.width + 8, y, maxWidth: view.width - (outer.x + outer.width + 8) - 4 }
    if (outer.x - 8 - width >= 4) return { x: outer.x - 8 - width, y, maxWidth: width }
    // No room beside it: over (or under) the whole piece, in line with the part.
    const x = Math.max(4, Math.min(view.width - width - 4, rect.x - 1.5))
    if (outer.y >= height + 8) return { x, y: outer.y - height - 6, maxWidth: Math.max(120, view.width - x - 4) }
    if (outer.y + outer.height + height + 10 <= view.height) return { x, y: outer.y + outer.height + 6, maxWidth: Math.max(120, view.width - x - 4) }
  }
  const x = Math.max(4, Math.min(view.width - width - 4, rect.x - 1.5))
  if (rect.y >= height + 8) return { x, y: rect.y - height - 4, maxWidth: Math.max(120, view.width - x - 4) }
  return { x, y: Math.min(view.height - height - 4, rect.y + rect.height + 5), maxWidth: Math.max(120, view.width - x - 4) }
}

/** The container the handles are positioned in (the overlay over the game). */
const overlayOf = (el: Element): HTMLElement | null => el.closest<HTMLElement>('[data-testid=pause-edit]')

/** Drags a handle: sizing (corner) or widening (side). */
function useHandleDrag() {
  return (mode: UiEditMode, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const overlay = overlayOf(event.currentTarget)
    if (!overlay) return
    const base = overlay.getBoundingClientRect()
    const local = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - base.left, y: e.clientY - base.top })
    const drag = beginPausedUiDrag(mode, local(event))
    if (!drag) return
    const target = event.currentTarget
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // A scripted pointer: moves still come here.
    }
    let done = false
    const finish = (cancel: boolean) => {
      if (done) return
      done = true
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', key, true)
      if (cancel) drag.cancel()
      else drag.end()
      // The keyboard stays with the paused game (W, Delete, Mod+Z).
      overlay.querySelector<HTMLElement>('[data-pause-edit=canvas]')?.focus({ preventScroll: true })
    }
    const move = (e: PointerEvent) => drag.move(local(e), e.ctrlKey || e.metaKey)
    const up = () => finish(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      finish(true)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
    window.addEventListener('keydown', key, true)
  }
}

function Selection({ ui, rect, view, anchorRect }: { ui: UiHit; rect: UiRect; view: { width: number; height: number }; anchorRect: UiRect }) {
  // Re-read when a document changes (what it is, where it grows from).
  const docs = useUiDocs((s) => s.docs)
  const sceneDoc = useSceneStore((s) => s.doc)
  const target = useMemo(() => editTarget(ui), [ui, docs]) // eslint-disable-line react-hooks/exhaustive-deps
  // Where it grows from, measured where it was before a drag (so the handle never jumps during one).
  const sides = useMemo(() => sizeSides(target, sceneInputs(sceneDoc), anchorRect, view), [target, sceneDoc, anchorRect, view])
  const dragging = usePauseEdit((s) => s.dragging)
  const typing = usePauseEdit((s) => s.uiTyping)
  const startDrag = useHandleDrag()
  const corner = handleCorner(sides)
  const sizable = !ui.spot && (canSize(target) || target.kind === 'inner')
  const wide = !ui.spot && canWiden(target)
  const name = ui.spot && ui.said?.[0] ? `“${ui.said[0]}”` : ui.text && ui.kind !== 'node' ? `“${ui.text}”` : ui.label
  const label = labelPlace(name, rect, ui.outer?.rect ?? null, view)
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      data-testid="pause-ui-selected"
    >
      <div aria-hidden className="absolute -inset-px rounded-[2px] shadow-[0_0_0_1.5px_var(--color-accent)]" />
      {!typing ? (
        <span
          className="absolute max-w-64 truncate rounded-[4px] bg-accent px-1.5 py-px text-2xs leading-4 font-medium whitespace-nowrap text-white shadow-popover"
          style={{ left: label.x - rect.x, top: label.y - rect.y, maxWidth: label.maxWidth }}
          data-testid="pause-ui-label"
        >
          {name}
        </span>
      ) : null}
      {sizable && !typing ? (
        <div
          role="slider"
          aria-label={`Size ${name}: drag`}
          aria-valuenow={Math.round(rect.width)}
          className={cn(
            // A 24 px target around a small square: easy to grab, small to look at.
            'pointer-events-auto absolute z-20 flex size-6 items-center justify-center',
            corner.right ? '-right-3' : '-left-3',
            corner.bottom ? '-bottom-3' : '-top-3',
            corner.right === corner.bottom ? 'cursor-nwse-resize' : 'cursor-nesw-resize',
          )}
          onPointerDown={(e) => startDrag('size', e)}
          data-testid="pause-ui-size"
        >
          <span className={cn('size-2 rounded-[2px] border-[1.5px] border-accent bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]', dragging && 'scale-110')} />
        </div>
      ) : null}
      {wide && !typing && rect.height >= 14 ? (
        <div
          role="slider"
          aria-label={`Width of ${name}: drag`}
          aria-valuenow={Math.round(rect.width)}
          className={cn('pointer-events-auto absolute top-1/2 z-20 flex h-7 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center', sides.h === 'end' ? '-left-3' : '-right-3')}
          onPointerDown={(e) => startDrag('width', e)}
          data-testid="pause-ui-width"
        >
          <span className="h-3 w-1 rounded-full border border-accent bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)]" />
        </div>
      ) : null}
    </div>
  )
}

/** Where a part dragged among the others lands: a line between them, and its box following the pointer. */
export function ReorderMarks({ line, ghost }: { line: InsertLine; ghost: UiRect }) {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-[2px] border border-dashed border-accent bg-[color-mix(in_srgb,var(--color-accent)_12%,transparent)] opacity-80"
        style={{ left: ghost.x, top: ghost.y, width: ghost.width, height: ghost.height }}
        data-testid="ui-reorder-ghost"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-full bg-accent shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
        style={line.vertical ? { left: Math.round(line.x) - 1, top: line.y - 2, width: 2, height: line.length + 4 } : { left: line.x - 2, top: Math.round(line.y) - 1, width: line.length + 4, height: 2 }}
        data-testid="ui-reorder-line"
      >
        {/* Small ends, so the line reads as "here" even when short. */}
        <span className={cn('absolute size-1.5 rounded-full bg-accent', line.vertical ? '-top-0.5 left-1/2 -translate-x-1/2' : 'top-1/2 -left-0.5 -translate-y-1/2')} />
        <span className={cn('absolute size-1.5 rounded-full bg-accent', line.vertical ? '-bottom-0.5 left-1/2 -translate-x-1/2' : 'top-1/2 -right-0.5 -translate-y-1/2')} />
      </div>
    </>
  )
}

function Reorder() {
  const reorder = usePauseEdit((s) => s.uiDrag?.reorder ?? null)
  return reorder ? <ReorderMarks line={reorder.line} ghost={reorder.ghost} /> : null
}

function Guides() {
  const guides = usePauseEdit((s) => s.uiDrag?.guides ?? null)
  if (!guides?.length) return null
  return (
    <>
      {guides.map((g) => (
        <div
          key={`${g.axis}${g.at}`}
          aria-hidden
          className="pointer-events-none absolute"
          style={g.axis === 'x' ? { left: Math.round(g.at), top: 0, bottom: 0, width: 1, background: GUIDE } : { top: Math.round(g.at), left: 0, right: 0, height: 1, background: GUIDE }}
          data-testid="pause-ui-guide"
        />
      ))}
    </>
  )
}

/** Next to a piece that can't move or size on its own: why, and the way to make it possible. */
function Offer({ ui, rect, offer, view }: { ui: UiHit; rect: UiRect; offer: UiOffer; view: { width: number; height: number } }) {
  const busy = useRef(false)
  const width = Math.min(360, view.width - 16)
  // Beside the whole piece it is part of (a card), so it never covers the card; else beside the piece itself.
  const around = ui.outer?.rect ?? rect
  const left = Math.max(8, Math.min(view.width - width - 8, rect.x + rect.width / 2 - width / 2))
  // Under it, or over it when there is no room under it.
  const under = around.y + around.height + 96 < view.height || around.y < 96
  const own = offer.own
  const convert = async () => {
    if (!own || busy.current) return
    busy.current = true
    const made = await makeOwnInGame(own, ui)
    busy.current = false
    if (!made) return
    pauseEditStore.setState({ uiOffer: null })
    noteSaved(`${OWN_FILES[own].label} is yours now · ${made.path}`, { undo: true })
  }
  return (
    <div
      ref={motionRef} data-motion="rise" className={cn(floatingSurface, 'pointer-events-auto absolute z-30 flex items-start gap-2 rounded-lg py-2 pr-1.5 pl-3 text-xs leading-[18px] text-fg shadow-popover')}
      style={{ left, width, ...(under ? { top: Math.min(view.height - 90, around.y + around.height + 10) } : { bottom: view.height - around.y + 10 }) }}
      onPointerDown={(e) => e.stopPropagation()}
      data-testid="pause-ui-offer"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-fg">{offer.text}</span>
        {own ? (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <Button size="sm" variant="accent" icon={Sparkles} onClick={() => void convert()} data-testid="pause-ui-make-own">
              {own === 'hud' ? 'Make the HUD my own' : 'Make this screen my own'}
            </Button>
            <span className="text-fg-muted">to change it on its own</span>
          </div>
        ) : null}
      </div>
      <IconButton label="Not now" icon={X} size="sm" tooltip={false} onClick={() => pauseEditStore.setState({ uiOffer: null })} />
    </div>
  )
}

/** Retyping a piece's words in place (double-click): a field over it; Enter keeps, Esc goes back. */
function Retype({ ui, rect }: { ui: UiHit; rect: UiRect }) {
  const docs = useUiDocs((s) => s.docs)
  const sceneDoc = useSceneStore((s) => s.doc)
  const target = useMemo(() => editTarget(ui), [ui, docs]) // eslint-disable-line react-hooks/exhaustive-deps
  const wordsId = usePauseEdit((s) => s.uiWords)
  const code = useLiveNumbers((s) => (wordsId ? (s.scans[wordsId.slice(0, wordsId.indexOf('#'))]?.numbers.find((n) => n.id === wordsId) ?? null) : null))
  const value = useMemo(() => {
    if (code) return String(code.value)
    if (target.kind === 'node') return findNode(target.doc, target.node)?.text ?? ''
    if (ui.param) {
      const words = sceneInputs(sceneDoc).rules?.[ui.param]
      return typeof words === 'string' ? words : (ui.text ?? '')
    }
    return ui.text ?? ''
  }, [target, ui, sceneDoc, code])
  const view = usePauseEdit((s) => s.view?.size ?? null) ?? { width: 960, height: 540 }
  // Wide enough for the words as written (with their {values}), inside the view.
  const width = Math.min(view.width - 16, Math.max(180, rect.width + 24, value.length * 7.4 + 32))
  const left = Math.max(8, Math.min(view.width - width - 8, rect.x + rect.width / 2 - width / 2))
  const close = () => {
    pauseEditStore.setState({ uiTyping: false, uiWords: null })
    document.querySelector<HTMLElement>('[data-pause-edit=canvas]')?.focus({ preventScroll: true })
  }
  const commit = (text: string) => {
    if (code) void commitLive(code, text)
    else if (target.kind === 'node') {
      const node = findNode(target.doc, target.node)
      const label = `Retype ${node ? nodeLabel(node) : target.node}`
      applyUiDoc(target.path, [{ node: target.node, text }], { label })
    } else if (ui.param) {
      const rules = holders(sceneStore.getState().doc).rules
      if (!rules) return
      const what = ui.text ? `“${ui.text}”` : 'the words'
      sceneStore.getState().commit(`Retype ${what}`, (d) => {
        const entity = d.entities.find((e) => e.id === rules.id)
        if (!entity) return d
        const behaviors = (entity.components.behaviors ?? {}) as Record<string, Record<string, unknown>>
        return updateEntity(d, rules.id, { components: { behaviors: { ...behaviors, GameRules: { ...behaviors.GameRules, [ui.param!]: text } } } as Entity['components'] })
      })
    }
  }
  return (
    <div
      ref={motionRef} data-motion="pop" className="pointer-events-auto absolute z-30 rounded-md bg-overlay p-0.5 shadow-popover"
      style={{ left, top: rect.y + rect.height / 2 - 15, width }}
      onPointerDown={(e) => e.stopPropagation()}
      data-testid="pause-ui-retype"
    >
      <InlineText value={value} autoEdit commitOnUnmount aria-label="Words" className="h-6 text-sm leading-6" onCommit={commit} onEditingChange={(editing) => {
          if (!editing) close()
        }} />
      <p className="px-1 pt-1 pb-0.5 text-2xs leading-3 text-fg-subtle">
        Enter keeps it · Esc goes back{code?.holes ? ' · the game fills in {names}' : target.kind === 'node' && !code ? ' · {name} shows a value' : ''}
      </p>
    </div>
  )
}

export function UiHandles() {
  const ui = usePauseEdit((s) => s.ui)
  const rect = usePauseEdit((s) => s.uiRect)
  const hover = usePauseEdit((s) => s.hover?.ui ?? null)
  const dragging = usePauseEdit((s) => s.dragging)
  const drawn = usePauseEdit((s) => s.uiDrag?.rect ?? null)
  const offer = usePauseEdit((s) => s.uiOffer)
  const typing = usePauseEdit((s) => s.uiTyping)
  const size = usePauseEdit((s) => s.view?.size ?? null)
  const view = size ?? { width: 960, height: 540 }
  // A document is read when the pointer first goes over it (a click on its button then picks the button).
  const hoverDoc = hover?.doc ?? null
  const docsLoaded = useUiDocs((s) => (hoverDoc ? !!s.docs[hoverDoc]?.loaded : true))
  useEffect(() => {
    if (hoverDoc && !docsLoaded) void loadUiDoc(hoverDoc)
  }, [hoverDoc, docsLoaded])
  // What a click there would select: the whole piece, or the part inside the one selected.
  const hoverPick = hover ? uiClickTarget(hover, ui, uiNodeType) : null
  const hoverBox = hoverPick ? (hoverPick.spot ?? hoverPick.rect) : null
  const hoverRect = hoverBox && (!sameUi(hoverPick, ui) || (ui?.spot && JSON.stringify(ui.spot) !== JSON.stringify(hoverBox))) ? hoverBox : null
  const shown = drawn ?? rect
  return (
    <>
      {hoverRect && !dragging ? <HoverBox rect={hoverRect} /> : null}
      {ui && shown ? <Selection ui={ui} rect={shown} view={view} anchorRect={rect ?? shown} /> : null}
      <Guides />
      <Reorder />
      {ui && shown && offer && !dragging ? <Offer ui={ui} rect={shown} offer={offer} view={view} /> : null}
      {ui && shown && typing ? <Retype ui={ui} rect={shown} /> : null}
    </>
  )
}
