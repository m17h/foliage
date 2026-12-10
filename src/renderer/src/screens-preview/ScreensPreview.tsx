/**
 * Preview screens: the game's built-in screens (title, pause, settings, how
 * to play, win, game over) and its HUD and dialog box, drawn over the
 * viewport by the game's own UI code, without starting Play. Click a part to
 * choose it, drag it to move it, drag its corner handle to size it; the
 * panel beside it holds the same settings as the Screen style card (and the
 * Game rules card's words for that screen). Every change is one undo step
 * on the scene. Esc or Done closes it; starting Play closes it too.
 *
 * The project's own screens (UI documents, `ui/*.ui.json`) are listed too and
 * drawn by the game's renderer with sample values (DocPreview).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { Paintbrush, PanelRightClose, PanelRightOpen, X } from 'lucide-react'
import { PREVIEW_PARTS, PREVIEW_SCREENS, PREVIEW_SCREEN_LABELS, ScreenPreview, previewLook, type PreviewScreen } from '@runtime/gameplay/ui-preview'
import { UI_PART_LABELS, type UiPart } from '@runtime/gameplay/ui-style'
import { Button, IconButton, SegmentedControl, Select, motionRef, useMotionRef } from '@/components/ui'
import { isUiDocPath } from '@shared/ui-doc/format'
import { projectPaths } from '@/ui-docs/add'
import { loadUiDoc, useUiDocs } from '@/ui-docs/store'
import { DocPreview, docLabel } from './DocPreview'
import { PartSettingsBody } from './PartSettings'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { makeGesture } from '@/panels/inspector/edit'
import { findBehavior, usePlayStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { dropPlace, holders, placeContext, previewInputs, resizedSize, storedStyle, writeStyle } from './model'
import { screensPreviewStore } from './store'

type Rect = { left: number; top: number; width: number; height: number }

export function ScreensPreview() {
  const open = screensPreviewStore((s) => s.open)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  useEffect(() => {
    if (playing && screensPreviewStore.getState().open) screensPreviewStore.getState().close()
  }, [playing])
  return open && !playing ? <PreviewOverlay /> : null
}

function PreviewOverlay() {
  const screen = screensPreviewStore((s) => s.screen)
  const part = screensPreviewStore((s) => s.part)
  const shownDoc = screensPreviewStore((s) => s.doc)
  const files = useProjectStore((s) => s.files)
  const docs = useMemo(() => [...projectPaths(files)].filter(isUiDocPath).sort(), [files])
  // Their own names ("HUD", "Shop") once read.
  useEffect(() => {
    for (const path of docs) void loadUiDoc(path)
  }, [docs])
  const docNames = useUiDocs((s) => docs.map((path) => s.docs[path]?.doc?.name || '').join('\n'))
  // The file shown went (undo of "Make this screen my own", or it was removed): back to the built-in screen.
  const shownGone = useUiDocs((s) => (shownDoc ? !!s.docs[shownDoc]?.loaded && !s.docs[shownDoc]?.doc && !s.docs[shownDoc]?.error : false))
  useEffect(() => {
    if (shownGone) screensPreviewStore.getState().showDoc(null)
  }, [shownGone])
  const doc = useSceneStore((s) => s.doc)
  const infos = usePlayStore((s) => s.behaviors)
  const projectName = useProjectStore((s) => s.project?.name ?? '')
  const rulesInfo = findBehavior(infos, 'GameRules') ?? null
  const hudInfo = findBehavior(infos, 'Hud') ?? null
  const inputs = useMemo(() => previewInputs(doc, { rules: rulesInfo, hud: hudInfo }, projectName), [doc, rulesInfo, hudInfo, projectName])
  const rootRef = useRef<HTMLDivElement>(null)
  const outerRef = useRef<HTMLDivElement>(null)
  const [panelSlot, setPanelSlot] = useState<HTMLDivElement | null>(null)
  const [outer, setOuter] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = outerRef.current
    if (!el) return
    const measure = () => setOuter({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const folded = screensPreviewStore((s) => s.panelFolded)
  const stage = stageRect(outer, !folded)
  const hostRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<ScreenPreview | null>(null)
  const [rects, setRects] = useState<Partial<Record<UiPart, Rect>>>({})
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hover, setHover] = useState<UiPart | null>(null)

  // The game's UI on a page element of ours: made once, shown again whenever a setting changes.
  useEffect(() => {
    const host = hostRef.current!
    const preview = new ScreenPreview(host, (path) => projectFileUrl(path), inputs.sceneMode)
    previewRef.current = preview
    let raf = 0
    let last = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      preview.tick()
      const root = rootRef.current
      if (!root) return
      const base = root.getBoundingClientRect()
      const next: Partial<Record<UiPart, Rect>> = {}
      for (const p of PREVIEW_PARTS[screensPreviewStore.getState().screen]) {
        const el = preview.ui.partElement(p)
        const r = el?.getBoundingClientRect()
        if (r && r.width > 0 && r.height > 0) next[p] = { left: Math.round(r.left - base.left), top: Math.round(r.top - base.top), width: Math.round(r.width), height: Math.round(r.height) }
      }
      const key = JSON.stringify(next) + base.width + 'x' + base.height
      if (key !== last) {
        last = key
        setRects(next)
        setSize({ width: base.width, height: base.height })
      }
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      preview.dispose()
      previewRef.current = null
    }
    // The preview is made once; `show` below follows every change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    previewRef.current?.show(screen, inputs)
  }, [screen, inputs])

  // Esc closes (not while typing in a field).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.defaultPrevented) return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      e.stopPropagation()
      screensPreviewStore.getState().close()
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [])

  const select = (p: UiPart | null) => screensPreviewStore.getState().select(p)

  /** Drag a part to move it (`mode` move) or its handle to size it; one undo step when let go. */
  const startDrag = (p: UiPart, mode: 'move' | 'size', event: ReactPointerEvent<HTMLDivElement>, handleLeft = false) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    select(p)
    const start = rects[p]
    if (!start) return
    const target = event.currentTarget
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // A pointer the page doesn't know (a scripted event): the moves still come to the part.
    }
    const x0 = event.clientX
    const y0 = event.clientY
    const startInputs = inputs
    const view = { ...size }
    const startSize = Number(storedStyle(sceneDoc())[`${p}Size`] ?? 100)
    const label = UI_PART_LABELS[p].toLowerCase()
    const gesture = makeGesture<Record<string, string | number>>({ label: () => (mode === 'move' ? `Move ${label}` : `Resize ${label}`), apply: (d, values) => writeStyle(d, values) })
    let begun = false
    let last: Record<string, string | number> | null = null
    const move = (e: PointerEvent) => {
      const dx = e.clientX - x0
      const dy = e.clientY - y0
      if (!begun && Math.hypot(dx, dy) < 3) return
      if (!begun) {
        begun = true
        gesture.begin()
      }
      if (mode === 'move') last = dropPlace(p, { ...start, left: start.left + dx, top: start.top + dy }, placeContext(view.width, view.height, startInputs, p), startInputs)
      else last = { [`${p}Size`]: resizedSize(startSize, start.width, start.width + (handleLeft ? -dx : dx)) }
      gesture.live(last)
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      if (begun && last) gesture.end(last)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const parts = PREVIEW_PARTS[screen]
  // The panel sits beside the stage, never over the screen.
  const panelLeft = false
  const look = screen === 'hud' || screen === 'dialog' ? previewLook(inputs, 'hud') : previewLook(inputs)
  const h = holders(doc)

  return (
    <div ref={useMotionRef(outerRef)} data-motion="fade" className="absolute inset-0 z-20 overflow-hidden" data-testid="screens-preview">
      {/* The stage: the game's view, as big as fits in the space the bar and the panel leave free (same shape as the viewport). */}
      {/* Around the stage: the world dimmed, so the game's view stands out. */}
      {[
        { left: 0, top: 0, right: 0, height: stage.top },
        { left: 0, top: stage.top + stage.height, right: 0, bottom: 0 },
        { left: 0, top: stage.top, width: stage.left, height: stage.height },
        { left: stage.left + stage.width, top: stage.top, right: 0, height: stage.height },
      ].map((r, i) => (
        <div key={i} aria-hidden className="pointer-events-none absolute" style={{ ...r, background: 'rgba(8, 9, 14, 0.55)' }} data-testid="screens-preview-dim" />
      ))}
      <div ref={rootRef} className="absolute overflow-hidden" style={{ ...stage, boxShadow: '0 0 0 1px rgba(255,255,255,0.28)' }} data-testid="screens-preview-stage">
      {/* Its own stacking context: the game UI's layers stay under the outlines, the bar and the panel. */}
      <div ref={hostRef} className="pointer-events-none absolute inset-0 isolate" aria-hidden style={shownDoc ? { opacity: 0 } : undefined} />
      {shownDoc ? <DocPreview path={shownDoc} inputs={inputs} panelSlot={panelSlot} /> : null}
      {/* What a click picks: each part shown, outlined while the pointer is over it. */}
      <div className={cn('absolute inset-0', shownDoc && 'hidden')} onPointerDown={() => select(null)}>
        {(shownDoc ? [] : parts).map((p) => {
          const r = rects[p]
          if (!r) return null
          const on = p === part
          const handleLeft = r.left + r.width / 2 > (size.width * 2) / 3
          return (
            <div
              key={p}
              role="button"
              aria-label={`${UI_PART_LABELS[p]}: drag to move`}
              aria-pressed={on}
              className={cn(
                'absolute cursor-move rounded-[3px] outline-offset-2 transition-[outline-color] duration-100',
                on ? 'outline-2 outline-accent' : hover === p ? 'outline-1 outline-dashed outline-accent/80' : 'outline-1 outline-dashed outline-white/25',
              )}
              style={{ left: r.left, top: r.top, width: r.width, height: r.height, outlineStyle: on ? 'solid' : 'dashed' }}
              onPointerEnter={() => setHover(p)}
              onPointerLeave={() => setHover((x) => (x === p ? null : x))}
              onPointerDown={(e) => startDrag(p, 'move', e)}
            >
              {on || hover === p ? (
                <span className="pointer-events-none absolute -top-6 left-0 whitespace-nowrap rounded-full border border-line-strong bg-overlay/95 px-2 py-0.5 text-2xs text-fg shadow-popover">{UI_PART_LABELS[p]}</span>
              ) : null}
              {on ? (
                <div
                  role="slider"
                  aria-label={`${UI_PART_LABELS[p]}: drag to resize`}
                  aria-valuenow={Number(storedStyle(doc)[`${p}Size`] ?? 100)}
                  className={cn('absolute -bottom-1.5 size-3 rounded-[2px] border border-white bg-accent shadow', handleLeft ? '-left-1.5 cursor-nesw-resize' : '-right-1.5 cursor-nwse-resize')}
                  onPointerDown={(e) => startDrag(p, 'size', e, handleLeft)}
                />
              ) : null}
            </div>
          )
        })}
      </div>
      </div>
      <div ref={setPanelSlot} className="contents" />

      {/* Which screen, and Done. */}
      <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center px-2">
        <div className="pointer-events-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-lg border border-line-strong bg-overlay/95 p-1 pl-2.5 shadow-popover backdrop-blur-sm">
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-fg">
            <Paintbrush size={13} aria-hidden className="text-accent-hover" />
            Preview
          </span>
          <SegmentedControl<PreviewScreen>
            aria-label="Screen to preview"
            value={shownDoc ? ('' as PreviewScreen) : screen}
            onValueChange={(s) => screensPreviewStore.getState().setScreen(s)}
            options={PREVIEW_SCREENS.map((s) => ({ value: s, label: PREVIEW_SCREEN_LABELS[s] }))}
          />
          {docs.length ? (
            <Select
              aria-label="Your screens"
              className="w-36 shrink-0"
              value={shownDoc ?? undefined}
              placeholder="Your screens"
              onValueChange={(path) => screensPreviewStore.getState().showDoc(path)}
              options={docs.map((path, i) => ({ value: path, label: docNames.split('\n')[i] || docLabel(path) }))}
            />
          ) : null}
          {folded ? (
            <Button size="sm" variant="secondary" icon={PanelRightOpen} onClick={() => screensPreviewStore.getState().setPanelFolded(false)}>
              Settings
            </Button>
          ) : null}
          <Button size="sm" variant="primary" onClick={() => screensPreviewStore.getState().close()}>
            Done
          </Button>
        </div>
      </div>

      {shownDoc ? null : <SettingsPanel screen={screen} part={part} left={panelLeft} look={look} hasRules={!!h.rules} rulesId={h.rules?.id ?? null} />}
    </div>
  )
}

const sceneDoc = () => sceneStore.getState().doc

/** The bar's height above the stage and the panel's width beside it (px), with their margins. */
const BAR_SPACE = 52
const PANEL_SPACE = 252 + 24

/**
 * Where the game's view is drawn: the biggest box of the viewport's shape that fits in what the bar
 * (above) and the settings panel (right) leave free, centered there. A narrow view keeps the whole
 * width (the panel folds to a button).
 */
export function stageRect(outer: { width: number; height: number }, panel = true): { left: number; top: number; width: number; height: number } {
  if (outer.width <= 0 || outer.height <= 0) return { left: 0, top: 0, width: outer.width, height: outer.height }
  const right = panel && outer.width >= 760 ? PANEL_SPACE : 12
  const free = { left: 12, top: BAR_SPACE, width: Math.max(120, outer.width - 12 - right), height: Math.max(90, outer.height - BAR_SPACE - 12) }
  const scale = Math.min(free.width / outer.width, free.height / outer.height)
  const width = Math.round(outer.width * scale)
  const height = Math.round(outer.height * scale)
  return { left: Math.round(free.left + (free.width - width) / 2), top: Math.round(free.top + (free.height - height) / 2), width, height }
}

function SettingsPanel({ screen, part, left, look }: { screen: PreviewScreen; part: UiPart | null; left: boolean; look: string; hasRules: boolean; rulesId: string | null }) {
  const panelStyle = { '--field-label-width': '104px' } as CSSProperties
  // Folded to a small button, so the whole screen shows in a narrow view.
  const folded = screensPreviewStore((s) => s.panelFolded)
  const setFolded = screensPreviewStore.getState().setPanelFolded
  if (folded) return null
  return (
    <div
      ref={motionRef} data-motion="right" className={cn('pointer-events-auto absolute top-14 bottom-3 flex w-[252px] max-w-[45%] min-w-[200px] flex-col overflow-hidden rounded-lg border border-line-strong bg-overlay/95 shadow-popover backdrop-blur-sm', left ? 'left-3' : 'right-3')}
      style={panelStyle}
      data-testid="screens-preview-panel"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="truncate text-xs font-medium text-fg">{part ? UI_PART_LABELS[part] : 'Look of every screen'}</span>
        <div className="flex shrink-0 items-center">
          {part ? <IconButton label="Back to the look" icon={X} onClick={() => screensPreviewStore.getState().select(null)} /> : null}
          <IconButton label="Hide settings" icon={PanelRightClose} onClick={() => setFolded(true)} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
        <PartSettingsBody screen={screen} part={part} look={look} onMadeOwn={(made) => screensPreviewStore.getState().showDoc(made.path)} onShowOwn={(path) => screensPreviewStore.getState().showDoc(path)} />
      </div>
    </div>
  )
}
