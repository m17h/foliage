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
import type { ParamSpec } from '@shared/behavior'
import { Button, IconButton, SegmentedControl, Select } from '@/components/ui'
import { isUiDocPath } from '@shared/ui-doc/format'
import { projectPaths } from '@/ui-docs/add'
import { DocPreview, docLabel } from './DocPreview'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { ParamRow } from '@/panels/inspector/ParamControl'
import { paramShown } from '@/panels/inspector/behavior-model'
import { commitScene, makeGesture } from '@/panels/inspector/edit'
import { findBehavior, usePlayStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { LOOK_KEYS, SCREEN_STYLE, STYLE_INFO, dropPlace, holders, partKeys, placeContext, previewInputs, resizedSize, storedStyle, writeStyle } from './model'
import { screensPreviewStore } from './store'

type Rect = { left: number; top: number; width: number; height: number }

/** The Game rules card's words (and colors) for each screen, shown under the part's place. */
const SCREEN_WORDS: Partial<Record<PreviewScreen, readonly string[]>> = {
  title: ['titleText', 'subtitle', 'titleImage', 'titleImageSize', 'startText', 'titleColor'],
  pause: ['pauseText', 'resumeText', 'restartText', 'helpLabel', 'settingsText', 'quitText', 'titleColor'],
  settings: ['settingsText', 'backText', 'titleColor'],
  help: ['helpLabel', 'helpText', 'backText', 'titleColor'],
  win: ['winText', 'nextText', 'againText', 'winColor'],
  lose: ['loseText', 'tryAgainText', 'startOverText', 'loseColor'],
}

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
  const doc = useSceneStore((s) => s.doc)
  const infos = usePlayStore((s) => s.behaviors)
  const projectName = useProjectStore((s) => s.project?.name ?? '')
  const rulesInfo = findBehavior(infos, 'GameRules') ?? null
  const hudInfo = findBehavior(infos, 'Hud') ?? null
  const inputs = useMemo(() => previewInputs(doc, { rules: rulesInfo, hud: hudInfo }, projectName), [doc, rulesInfo, hudInfo, projectName])
  const rootRef = useRef<HTMLDivElement>(null)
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
  const selected = part && rects[part] ? rects[part]! : null
  // The panel sits on the side away from the chosen part.
  const panelLeft = !!selected && selected.left + selected.width / 2 > size.width / 2
  const look = screen === 'hud' || screen === 'dialog' ? previewLook(inputs, 'hud') : previewLook(inputs)
  const h = holders(doc)

  return (
    <div ref={rootRef} className="absolute inset-0 z-20 overflow-hidden" data-testid="screens-preview">
      {/* Its own stacking context: the game UI's layers stay under the outlines, the bar and the panel. */}
      <div ref={hostRef} className="pointer-events-none absolute inset-0 isolate" aria-hidden style={shownDoc ? { visibility: 'hidden' } : undefined} />
      {shownDoc ? <DocPreview path={shownDoc} inputs={inputs} /> : null}
      {/* What a click picks: each part shown, outlined while the pointer is over it. */}
      <div className="absolute inset-0" onPointerDown={() => select(null)}>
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

      {/* Which screen, and Done. */}
      <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center px-2">
        <div className="pointer-events-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-lg border border-line-strong bg-overlay/95 p-1 pl-2.5 shadow-popover backdrop-blur-sm">
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-fg">
            <Paintbrush size={13} aria-hidden className="text-accent-hover" />
            Preview
          </span>
          <SegmentedControl<PreviewScreen>
            aria-label="Screen to preview"
            value={screen}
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
              options={docs.map((path) => ({ value: path, label: docLabel(path) }))}
            />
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

/**
 * The settings of one UI part (or of the look of every screen): ScreenStyle's rows for it and, on a
 * card, its words (GameRules). Shared by Preview screens and the inspector's card for a UI part picked
 * in the paused game (play/edit); chunk 4 moves it into its own file (PartSettings.tsx).
 */
export function PartSettingsBody({ screen, part, look }: { screen: PreviewScreen; part: UiPart | null; look: string }) {
  const doc = useSceneStore((s) => s.doc)
  const infos = usePlayStore((s) => s.behaviors)
  const h = holders(doc)
  const style = h.style
  const hasRules = !!h.rules
  const rulesId = h.rules?.id ?? null
  const overrides = style ? ((style.components.behaviors as Record<string, Record<string, unknown>>)[SCREEN_STYLE] ?? {}) : undefined
  const rulesInfo = findBehavior(infos, 'GameRules')
  const rulesOverrides = h.rules ? ((h.rules.components.behaviors as Record<string, Record<string, unknown>>).GameRules ?? {}) : undefined
  const specs = STYLE_INFO.params as Record<string, ParamSpec>
  const styleRow = (key: string) =>
    style && paramShown(specs[key]!, specs, overrides) ? <ParamRow key={key} ids={[style.id]} behavior={SCREEN_STYLE} behaviorTitle="Screen style" paramKey={key} spec={specs[key]!} overridesList={[overrides]} /> : null
  const words = SCREEN_WORDS[screen] ?? []
  return (
    <>
      {!style ? (
        <div className="flex flex-col gap-2 pb-2 text-xs text-fg-subtle">
          <p>Drag any part to move it, or its corner to size it. Fonts, colors and corners are set here.</p>
          <Button size="sm" variant="secondary" onClick={() => commitScene('Add screen style', (d) => writeStyle(d, {}))}>
            Style these screens
          </Button>
        </div>
      ) : part ? (
        partKeys(part).map(styleRow)
      ) : (
        <>
          <p className="pb-1 text-2xs text-fg-subtle">Over the {look} look. Click a part to place it; drag it or its corner.</p>
          {LOOK_KEYS.map(styleRow)}
        </>
      )}
      {hasRules && rulesInfo && rulesId && words.length && (!part || part === 'card') ? (
        <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2" role="group" aria-label="Words on this screen">
          <span className="text-2xs font-medium uppercase tracking-wide text-fg-faint">Words (Game rules)</span>
          {words
            .filter((k) => rulesInfo.params[k] && paramShown(rulesInfo.params[k]!, rulesInfo.params, rulesOverrides))
            .map((k) => (
              <ParamRow key={k} ids={[rulesId]} behavior="GameRules" behaviorTitle="Game rules" paramKey={k} spec={rulesInfo.params[k]!} overridesList={[rulesOverrides]} />
            ))}
        </div>
      ) : null}
    </>
  )
}

function SettingsPanel({ screen, part, left, look }: { screen: PreviewScreen; part: UiPart | null; left: boolean; look: string; hasRules: boolean; rulesId: string | null }) {
  const panelStyle = { '--field-label-width': '92px' } as CSSProperties
  // Folded to a small button, so the whole screen shows in a narrow view.
  const [folded, setFolded] = useState(false)
  if (folded)
    return (
      <div className={cn('pointer-events-auto absolute top-14', left ? 'left-3' : 'right-3')}>
        <Button size="sm" variant="secondary" icon={PanelRightOpen} onClick={() => setFolded(false)}>
          {part ? UI_PART_LABELS[part] : 'Look'}
        </Button>
      </div>
    )
  return (
    <div
      className={cn('pointer-events-auto absolute top-14 bottom-3 flex w-[252px] max-w-[45%] min-w-[200px] flex-col overflow-hidden rounded-lg border border-line-strong bg-overlay/95 shadow-popover backdrop-blur-sm', left ? 'left-3' : 'right-3')}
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
        <PartSettingsBody screen={screen} part={part} look={look} />
      </div>
    </div>
  )
}
