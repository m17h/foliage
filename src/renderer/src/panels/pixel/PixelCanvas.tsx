/**
 * The Pixel Studio's drawing canvas. Pointer input becomes strokes, shapes,
 * fills, color picks, selections and moves, each ONE undo step through the
 * pixel store's gestures (so the AI and the user edit the same document
 * through the same path). Rendering is imperative and incremental: the
 * frame is composited once at document size and only dirty rectangles are
 * recomposited when anything changes; the screen redraw is a scaled blit
 * plus overlays, coalesced to one per animation frame. React re-renders the
 * component only when tools or view options change, never per stroke.
 *
 * Keyboard: arrows move a pixel cursor (or nudge the selection), Enter uses
 * the tool there, Escape cancels a drag, then deselects.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { toHex } from '@shared/pixel/color'
import type { PixelDoc } from '@shared/pixel/format'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { Pen, createRaster, type Point } from '@shared/pixel/raster'
import { cn } from '@/lib/cn'
import { file as pixelFile, onPixelChange, pixelView, setPixelView, usePixelStore, type PixelChange } from '@/store/pixel'
import { activeFrame, activeLayerId, userGesture, userSetCels, type UserGesture } from './actions'
import { HIGHLIGHT_MS, liveHighlights, onHighlight } from './ai-activity'
import { drawCanvas, effectiveZoom, type DrawInput } from './canvas-draw'
import { FrameComposite, mergedValues, valueAt } from './composite'
import { watchCycleColors } from './cycle-preview'
import {
  combineSelection,
  lassoSelection,
  moveSelected,
  rectSelection,
  selectionOutline,
  shiftMask,
  wandSelection,
  type SelectMode,
} from './selection'
import { applyInk, constrainEnd, fillCoverage, rebaseCel, shapeBox, shapeCoverage, strokeCoverage, type InkOptions, type ShapeKind } from './strokes'
import { docUi, useStudio, type ToolId } from './studio-store'
import { clampPan, fitViewport, nextZoom, pixelAt, snapZoom, wheelSteps, zoomAt, type Viewport } from './view'

export interface ReferenceDraw {
  image: CanvasImageSource
  sx: number
  sy: number
  sw: number
  sh: number
  x: number
  y: number
  w: number
  h: number
}

export interface PixelCanvasHandle {
  fit(): void
  zoomBy(direction: 1 | -1): void
  actualSize(): void
  focus(): void
}

export interface PixelCanvasProps {
  path: string
  reference: ReferenceDraw | null
  /** Pixels to ring (a quality finding the user picked). */
  findings: [number, number][]
  /** Palette value whose pixels to show (palette "where is this used"). */
  usage: number | null
  onNotice(text: string): void
  onHover(info: { x: number; y: number; value: number } | null): void
  onContextMenu?(info: { x: number; y: number } | null): void
}

const PAINT_TOOLS: readonly ToolId[] = ['pencil', 'eraser', 'shade', 'dither', 'line', 'rect', 'ellipse', 'fill']
const BRUSH_TOOLS: readonly ToolId[] = ['pencil', 'eraser', 'shade', 'dither']
const SHAPES: Partial<Record<ToolId, ShapeKind>> = { line: 'line', rect: 'rect', ellipse: 'ellipse' }

const LABELS: Partial<Record<ToolId, string>> = {
  pencil: 'Draw',
  eraser: 'Erase',
  shade: 'Shade',
  dither: 'Dither',
  line: 'Line',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  move: 'Move pixels',
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; view: Viewport }
  | { kind: 'stroke'; tool: ToolId; gesture: UserGesture; layer: string; frame: number; base: Uint8Array; points: Point[]; coverage: Uint8Array; ink: InkOptions; perfect: boolean }
  | { kind: 'shape'; shape: ShapeKind; gesture: UserGesture; layer: string; frame: number; base: Uint8Array; a: Point; b: Point; coverage: Uint8Array; ink: InkOptions; constrain: boolean; center: boolean }
  | { kind: 'select-rect'; a: Point; b: Point; mode: SelectMode }
  | { kind: 'lasso'; points: Point[]; mode: SelectMode }
  | { kind: 'move'; gesture: UserGesture; layer: string; frame: number; base: Uint8Array; mask: Uint8Array; a: Point; dx: number; dy: number; copy: boolean; hasSelection: boolean; segs: [number, number, number, number][] }
  | { kind: 'pick'; secondary: boolean }

/** Pointer capture (ignored for pointers the browser doesn't track, such as synthetic test input). */
const capture = (e: ReactPointerEvent<HTMLCanvasElement>) => {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch {
    /* not an active pointer */
  }
}

const selectMode = (e: { shiftKey: boolean; altKey: boolean }): SelectMode => (e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace')

export const PixelCanvas = forwardRef<PixelCanvasHandle, PixelCanvasProps>(function PixelCanvas(props, ref) {
  const { path } = props
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const sizeRef = useRef(size)
  sizeRef.current = size
  const propsRef = useRef(props)
  propsRef.current = props

  const tool = useStudio((s) => s.tool)
  const settings = useStudio((s) => s.settings)
  const viewOptions = useStudio((s) => s.view)
  const pixelV = usePixelStore((s) => s.views[path])
  const docSize = usePixelStore((s) => {
    const d = s.files[path]?.doc
    return d ? `${d.width}x${d.height}` : ''
  })
  const [space, setSpace] = useState(false)
  const [dragKind, setDragKind] = useState<Drag['kind'] | null>(null)

  const state = useRef({
    drag: null as Drag | null,
    hover: null as [number, number] | null,
    keyboard: null as [number, number] | null,
    frame: -1,
    layer: '',
    composite: null as FrameComposite | null,
    onion: { before: [] as FrameComposite[], after: [] as FrameComposite[], key: '' },
    selectionSegs: null as [number, number, number, number][] | null,
    selectionFor: null as Uint8Array | null,
    raf: 0,
    animating: false,
    antsPhase: 0,
    usageFor: '',
    usage: null as Uint8Array | null,
    wheel: 0,
  })

  const doc = (): PixelDoc | null => pixelFile(path)?.doc ?? null

  // --- viewport --------------------------------------------------------------------------
  const viewport = (): Viewport => docUi(path).viewport ?? { zoom: 1, x: 0, y: 0 }
  /** True while the view is the automatic fit: it follows the canvas size until the user zooms or pans. */
  const autoFit = useRef(false)
  const setViewport = (v: Viewport, auto = false) => {
    autoFit.current = auto
    const d = doc()
    const next = d ? clampPan(v, d.width, d.height, sizeRef.current.width, sizeRef.current.height) : v
    useStudio.getState().patchDoc(path, { viewport: next })
  }
  const effective = (): Viewport => {
    const v = viewport()
    return { ...v, zoom: effectiveZoom(v.zoom, window.devicePixelRatio || 1) }
  }

  const fit = useCallback(() => {
    const d = doc()
    if (!d || !sizeRef.current.width) return
    setViewport(fitViewport(d.width, d.height, sizeRef.current.width, sizeRef.current.height), true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (direction) => {
      const v = viewport()
      setViewport(zoomAt(v, nextZoom(v.zoom, direction), sizeRef.current.width / 2, sizeRef.current.height / 2))
    },
    actualSize: () => {
      const v = viewport()
      setViewport(zoomAt(v, 1, sizeRef.current.width / 2, sizeRef.current.height / 2))
    },
    focus: () => canvasRef.current?.focus({ preventScroll: true }),
  }))

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Fit once there is room and no zoom was remembered, and again when the document is resized.
  const fittedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!size.width || !docSize) return
    const resized = fittedFor.current !== null && fittedFor.current !== docSize
    const first = fittedFor.current === null
    fittedFor.current = docSize
    if (resized || !docUi(path).viewport || autoFit.current) fit()
    void first
  }, [size.width, size.height, docSize, fit, path])

  // --- drawing ------------------------------------------------------------------------------
  const invalidate = useCallback(() => {
    const s = state.current
    if (s.raf) return
    s.raf = requestAnimationFrame(() => {
      s.raf = 0
      paint()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ensureComposite = (d: PixelDoc, force = false) => {
    const s = state.current
    const frame = activeFrame(path, d)
    if (!s.composite) s.composite = new FrameComposite()
    if (force || s.frame !== frame || s.composite.width !== d.width || s.composite.height !== d.height) {
      s.frame = frame
      s.composite.full(d, frame)
      s.onion.key = ''
    }
    // Onion skins: the frames before (red) and after (blue) the current one.
    const view = useStudio.getState().view
    const before = view.onion ? Array.from({ length: view.onionBefore }, (_, i) => frame - 1 - i).filter((f) => f >= 0) : []
    const after = view.onion ? Array.from({ length: view.onionAfter }, (_, i) => frame + 1 + i).filter((f) => f < d.frames.length) : []
    const key = `${frame}|${before.join(',')}|${after.join(',')}|${d.width}x${d.height}`
    if (s.onion.key !== key) {
      s.onion.key = key
      s.onion.before = before.map((f) => {
        const c = new FrameComposite({ tint: [240, 85, 93, 0.55] })
        c.full(d, f)
        return c
      })
      s.onion.after = after.map((f) => {
        const c = new FrameComposite({ tint: [79, 168, 255, 0.55] })
        c.full(d, f)
        return c
      })
    }
  }

  const paint = () => {
    const canvas = canvasRef.current
    const d = doc()
    const s = state.current
    const { width, height } = sizeRef.current
    if (!canvas || !d || !width) return
    const dpr = window.devicePixelRatio || 1
    const pw = Math.round(width * dpr)
    const ph = Math.round(height * dpr)
    if (canvas.width !== pw) canvas.width = pw
    if (canvas.height !== ph) canvas.height = ph
    ensureComposite(d)
    const studio = useStudio.getState()
    const ui = docUi(path)
    const view = effective()
    const now = performance.now()
    const frame = s.frame
    const hl = liveHighlights(now)
      .filter((h) => h.frame === frame)
      .map((h) => ({ rect: h.rect, pixels: h.pixels, t: (now - h.at) / HIGHLIGHT_MS }))
    const sel = pixelView(path).selection
    if (sel !== s.selectionFor) {
      s.selectionFor = sel
      s.selectionSegs = sel ? selectionOutline(sel, d.width, d.height) : null
    }
    const drag = s.drag
    let ants: DrawInput['ants'] = s.selectionSegs ? { segs: s.selectionSegs, dx: 0, dy: 0 } : null
    if (drag?.kind === 'move' && drag.hasSelection) ants = { segs: drag.segs, dx: drag.dx, dy: drag.dy }
    let preview: DrawInput['preview'] = null
    if (drag?.kind === 'select-rect') {
      const b = shapeBox(drag.a, drag.b)
      preview = { kind: 'rect', ...b }
    } else if (drag?.kind === 'lasso') preview = { kind: 'lasso', points: drag.points as [number, number][] }

    // Usage of a palette color on this frame.
    const usageValue = propsRef.current.usage
    const usageKey = usageValue ? `${usageValue}|${frame}|${pixelFile(path)?.version}` : ''
    if (usageKey !== s.usageFor) {
      s.usageFor = usageKey
      if (!usageValue) s.usage = null
      else {
        const merged = mergedValues(d, frame)
        s.usage = merged.map((v) => (v === usageValue ? 1 : 0))
      }
    }

    // Brush footprint under the pointer.
    let cursor: DrawInput['cursor'] = null
    const t = studio.tool
    const at = s.hover ?? s.keyboard
    if (at && !drag && PAINT_TOOLS.includes(t) && t !== 'fill') {
      const brush = BRUSH_TOOLS.includes(t) || SHAPES[t] ? studio.settings : null
      if (brush) {
        const p = new Pen(createRaster(d.width, d.height), {
          color: 1,
          size: brush.size,
          shape: brush.shape,
          mirrorX: brush.mirror === 'x' || brush.mirror === 'xy' ? d.width / 2 : null,
          mirrorY: brush.mirror === 'y' || brush.mirror === 'xy' ? d.height / 2 : null,
        })
        p.dab(at[0], at[1])
        const pixels: [number, number][] = []
        // Only the footprint's own box: bounded by the brush size and its mirrors.
        for (let i = 0; i < p.raster.data.length; i++) if (p.raster.data[i]) pixels.push([i % d.width, Math.floor(i / d.width)])
        const value = ui.primary
        const c = value ? d.palette[value - 1]?.color : null
        cursor = { pixels, erase: t === 'eraser' || !value, color: c && t !== 'shade' ? toHex(c) : null }
      }
    } else if (at && !drag && (t === 'fill' || t === 'picker' || t === 'wand')) cursor = { pixels: [at], erase: true, color: null }

    const pulse = (Math.sin(now / 260) + 1) / 2
    const ctx = canvas.getContext('2d')!
    drawCanvas(ctx, {
      width,
      height,
      dpr,
      view,
      docWidth: d.width,
      docHeight: d.height,
      art: s.composite!.canvas,
      onionBefore: s.onion.before.map((c) => c.canvas),
      onionAfter: s.onion.after.map((c) => c.canvas),
      reference: studio.view.reference === 'under' && propsRef.current.reference ? { ...propsRef.current.reference, opacity: studio.view.referenceOpacity } : null,
      background: studio.view.background,
      grid: studio.view.grid,
      tileGrid: studio.view.tileGrid,
      tiled: studio.view.tiled,
      guides: studio.view.guides,
      mirror: BRUSH_TOOLS.includes(t) || SHAPES[t] ? studio.settings.mirror : null,
      highlights: hl,
      findings: propsRef.current.findings,
      usage: s.usage,
      ants,
      antsPhase: s.antsPhase,
      preview,
      cursor,
      keyboardCursor: s.keyboard,
      pulse,
    })
    // Keep animating while something moves on its own.
    const moving = hl.length > 0 || propsRef.current.findings.length > 0 || !!ants
    if (moving && !s.animating) {
      s.animating = true
      const tick = () => {
        if (!s.animating) return
        s.antsPhase = (s.antsPhase + 0.5) % 8
        paint()
        const still = liveHighlights(performance.now()).length > 0 || propsRef.current.findings.length > 0 || !!(pixelView(path).selection || s.drag?.kind === 'move')
        if (still && canvasRef.current) setTimeout(() => requestAnimationFrame(tick), 50)
        else s.animating = false
      }
      setTimeout(() => requestAnimationFrame(tick), 50)
    }
  }

  // Color cycling preview (cycle-preview.ts): the canvas shows the colors moving while it plays.
  useEffect(
    () =>
      watchCycleColors(path, (valueMap) => {
        const s = state.current
        const d = doc()
        if (!d) return
        s.composite ??= new FrameComposite()
        s.frame = activeFrame(path, d)
        s.composite.full(d, s.frame, { valueMap })
        invalidate()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path],
  )

  // Redraw on any change of the document (dirty rectangles only).
  useEffect(() => {
    const s = state.current
    const d = doc()
    if (d) ensureComposite(d, true)
    invalidate()
    const off = onPixelChange(path, (change: PixelChange) => {
      const frame = activeFrame(path, change.doc)
      if (change.structure || !s.composite || s.frame !== frame) ensureComposite(change.doc, true)
      else {
        const rects = change.cels.filter((c) => c.frame === frame).map((c) => c.rect)
        if (rects.length) s.composite.update(change.doc, rects)
        else s.composite.update(change.doc, [])
        // Onion frames touched by the change.
        const touched = new Set(change.cels.map((c) => c.frame))
        if ([...touched].some((f) => f !== frame)) s.onion.key = ''
      }
      // Someone else (the AI) changed the cel being drawn on: keep their pixels under the stroke.
      const drag = s.drag
      if (change.source !== 'user' && drag && (drag.kind === 'stroke' || drag.kind === 'shape' || drag.kind === 'move')) {
        const mine = change.cels.filter((c) => c.layer === drag.layer && c.frame === drag.frame)
        if (mine.length) {
          const theirs = change.doc.cels[drag.layer]?.[drag.frame] ?? null
          for (const c of mine) drag.base = rebaseCel(drag.base, theirs, drag.kind === 'move' ? drag.mask : drag.coverage, c.rect, change.doc.width)
          queueMicrotask(() => {
            if (state.current.drag === drag) rerender(drag)
          })
        }
      }
      invalidate()
    })
    onHighlight(invalidate)
    return () => {
      off()
      onHighlight(null)
      if (s.raf) cancelAnimationFrame(s.raf)
      s.raf = 0
      s.animating = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, invalidate])

  // Frame, layer, selection, tools and view options: redraw (and recomposite for a new frame or onion setup).
  useEffect(() => {
    const d = doc()
    if (d) ensureComposite(d, state.current.frame !== (pixelV?.frame ?? 0))
    invalidate()
  }, [pixelV, tool, settings, viewOptions, props.reference, props.findings, props.usage, size, invalidate]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => useStudio.subscribe((s, prev) => {
    if (s.docs[path]?.viewport !== prev.docs[path]?.viewport || s.docs[path]?.primary !== prev.docs[path]?.primary) invalidate()
  }), [path, invalidate])

  // --- editing ------------------------------------------------------------------------------
  const inkFor = (t: ToolId, d: PixelDoc, secondary = false): InkOptions => {
    const st = useStudio.getState().settings
    const ui = docUi(path)
    const color = secondary ? ui.secondary : ui.primary
    const mask = pixelView(path).selection
    switch (t) {
      case 'eraser':
        return { ink: 'erase', color: 0, mask }
      case 'shade':
        return { ink: 'shade', color: 0, model: buildPaletteModel(d.palette.map((p) => p.color), d.ramps), steps: st.shade === 'darker' ? 1 : -1, mask, lockAlpha: true }
      case 'dither':
        return { ink: 'dither', color, secondary: secondary ? ui.primary : ui.secondary || null, pattern: st.pattern, mask, lockAlpha: st.lockAlpha }
      default:
        return { ink: color ? 'paint' : 'erase', color, mask, lockAlpha: st.lockAlpha }
    }
  }

  const rerender = (drag: Drag) => {
    const d = doc()
    if (!d) return
    const st = useStudio.getState().settings
    if (drag.kind === 'stroke') {
      drag.coverage = strokeCoverage(d.width, d.height, drag.points, { size: st.size, shape: st.shape, mirror: st.mirror, perfect: drag.perfect })
      drag.gesture.setCels([{ layer: drag.layer, frame: drag.frame, data: applyInk(drag.base, drag.coverage, d.width, drag.ink) }])
    } else if (drag.kind === 'shape') {
      const b = drag.constrain ? constrainEnd(drag.shape, drag.a, drag.b) : drag.b
      drag.coverage = shapeCoverage(d.width, d.height, drag.shape, drag.a, b, { size: st.size, shape: st.shape, mirror: st.mirror, fill: st.fillShapes, fromCenter: drag.center, perfect: st.perfect })
      drag.gesture.setCels([{ layer: drag.layer, frame: drag.frame, data: applyInk(drag.base, drag.coverage, d.width, drag.ink) }])
    } else if (drag.kind === 'move') {
      drag.gesture.setCels([{ layer: drag.layer, frame: drag.frame, data: moveSelected(drag.base, drag.mask, d.width, d.height, drag.dx, drag.dy, drag.copy) }])
    }
  }

  /** The layer to draw on, or a notice why it can't be. */
  const drawable = (d: PixelDoc): string | null => {
    const id = activeLayerId(path, d)
    const layer = d.layers.find((l) => l.id === id)!
    if (layer.locked) {
      propsRef.current.onNotice(`“${layer.name}” is locked. Unlock it in the layers list to draw on it.`)
      return null
    }
    if (!layer.visible) {
      propsRef.current.onNotice(`“${layer.name}” is hidden. Show it to draw on it.`)
      return null
    }
    return id
  }

  const pick = (x: number, y: number, secondary: boolean) => {
    const d = doc()
    if (!d) return
    const v = valueAt(d, activeFrame(path, d), x, y)
    useStudio.getState().patchDoc(path, secondary ? { secondary: v } : { primary: v })
  }

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top }
  }

  const startAt = (t: ToolId, x: number, y: number, mods: { shiftKey: boolean; altKey: boolean }, secondary = false): Drag | null => {
    const d = doc()
    if (!d) return null
    const frame = activeFrame(path, d)
    const sel = pixelView(path).selection
    // Dragging inside the selection with a selection tool moves the pixels.
    const inside = sel && x >= 0 && y >= 0 && x < d.width && y < d.height && sel[y * d.width + x]
    if (t === 'move' || ((t === 'select' || t === 'lasso') && inside && !mods.shiftKey && !(mods.altKey && t !== 'select'))) {
      const layer = drawable(d)
      if (!layer) return null
      const base = d.cels[layer]?.[frame] ?? new Uint8Array(d.width * d.height)
      const mask = sel ?? base.map((v) => (v ? 1 : 0))
      if (!mask.some((v) => v)) {
        propsRef.current.onNotice('Nothing to move on this layer.')
        return null
      }
      const gesture = userGesture(path, sel ? 'Move selection' : 'Move layer')
      if (!gesture) return null
      return { kind: 'move', gesture, layer, frame, base, mask, a: [x, y], dx: 0, dy: 0, copy: mods.altKey, hasSelection: !!sel, segs: sel ? selectionOutline(sel, d.width, d.height) : [] }
    }
    switch (t) {
      case 'picker':
        pick(x, y, secondary || mods.shiftKey)
        return { kind: 'pick', secondary: secondary || mods.shiftKey }
      case 'select':
        return { kind: 'select-rect', a: [x, y], b: [x, y], mode: selectMode(mods) }
      case 'lasso':
        return { kind: 'lasso', points: [[x, y]], mode: selectMode(mods) }
      case 'wand': {
        const values = useStudio.getState().settings.sampleAll ? mergedValues(d, frame) : d.cels[activeLayerId(path, d)]?.[frame] ?? new Uint8Array(d.width * d.height)
        const mask = wandSelection(values, d.width, d.height, x, y, useStudio.getState().settings.contiguous)
        setPixelView(path, { selection: combineSelection(sel, mask, selectMode(mods)) })
        return null
      }
      case 'fill': {
        const layer = drawable(d)
        if (!layer) return null
        const st = useStudio.getState().settings
        const base = d.cels[layer]?.[frame] ?? new Uint8Array(d.width * d.height)
        const source = st.sampleAll ? mergedValues(d, frame) : base
        const coverage = fillCoverage(source, d.width, d.height, x, y, { contiguous: st.contiguous })
        const data = applyInk(base, coverage, d.width, inkFor('fill', d, secondary))
        if (data !== base) userSetCels(path, [{ layer, frame, data }], 'Fill')
        return null
      }
      default:
        break
    }
    const shape = SHAPES[t]
    if (!BRUSH_TOOLS.includes(t) && !shape) return null
    const layer = drawable(d)
    if (!layer) return null
    const gesture = userGesture(path, LABELS[t] ?? 'Draw')
    if (!gesture) return null
    const base = d.cels[layer]?.[frame] ?? new Uint8Array(d.width * d.height)
    const ink = inkFor(t, d, secondary)
    if (shape) return { kind: 'shape', shape, gesture, layer, frame, base, a: [x, y], b: [x, y], coverage: new Uint8Array(0), ink, constrain: mods.shiftKey, center: mods.altKey }
    const last = lastPoint.current
    const points: Point[] = mods.shiftKey && last && last.path === path && t === 'pencil' ? [last.point, [x, y]] : [[x, y]]
    return { kind: 'stroke', tool: t, gesture, layer, frame, base, points, coverage: new Uint8Array(0), ink, perfect: t === 'pencil' && useStudio.getState().settings.perfect }
  }
  const lastPoint = useRef<{ path: string; point: Point } | null>(null)

  const finish = (drag: Drag, cancelled = false) => {
    const d = doc()
    if (drag.kind === 'stroke' || drag.kind === 'shape') {
      if (cancelled) drag.gesture.cancel()
      else drag.gesture.end()
      if (drag.kind === 'stroke') lastPoint.current = { path, point: drag.points[drag.points.length - 1]! }
    } else if (drag.kind === 'move') {
      if (cancelled) drag.gesture.cancel()
      else {
        drag.gesture.end()
        if (drag.hasSelection && d && (drag.dx || drag.dy)) setPixelView(path, { selection: shiftMask(drag.mask, d.width, d.height, drag.dx, drag.dy) })
      }
    } else if (!cancelled && d && drag.kind === 'select-rect') {
      const sel = pixelView(path).selection
      if (drag.a[0] === drag.b[0] && drag.a[1] === drag.b[1] && drag.mode === 'replace') setPixelView(path, { selection: null })
      else setPixelView(path, { selection: combineSelection(sel, rectSelection(d.width, d.height, drag.a, drag.b), drag.mode) })
    } else if (!cancelled && d && drag.kind === 'lasso') {
      const sel = pixelView(path).selection
      if (drag.points.length < 3 && drag.mode === 'replace') setPixelView(path, { selection: null })
      else setPixelView(path, { selection: combineSelection(sel, lassoSelection(d.width, d.height, drag.points), drag.mode) })
    }
  }

  const setDrag = (drag: Drag | null) => {
    state.current.drag = drag
    setDragKind(drag?.kind ?? null)
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    canvasRef.current?.focus({ preventScroll: true })
    state.current.keyboard = null
    if (state.current.drag) return
    const { sx, sy } = local(e)
    if (e.button === 1 || (e.button === 0 && space)) {
      capture(e)
      setDrag({ kind: 'pan', sx, sy, view: viewport() })
      return
    }
    if (e.button !== 0) return
    const [x, y] = pixelAt(effective(), sx, sy)
    const t = useStudio.getState().tool
    // Alt+click picks a color with any drawing tool (Alt with shapes starts from the center instead).
    if (e.altKey && (BRUSH_TOOLS.includes(t) || t === 'fill')) {
      pick(x, y, e.shiftKey)
      capture(e)
      setDrag({ kind: 'pick', secondary: e.shiftKey })
      return
    }
    const drag = startAt(t, x, y, e)
    if (!drag) {
      invalidate()
      return
    }
    capture(e)
    setDrag(drag)
    rerender(drag)
    invalidate()
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = state.current
    const { sx, sy } = local(e)
    const view = effective()
    const [x, y] = pixelAt(view, sx, sy)
    const d = doc()
    const prevHover = s.hover
    s.hover = d && x >= 0 && y >= 0 && x < d.width && y < d.height ? [x, y] : null
    if ((prevHover?.[0] !== s.hover?.[0] || prevHover?.[1] !== s.hover?.[1]) && d) {
      propsRef.current.onHover(s.hover ? { x: s.hover[0], y: s.hover[1], value: valueAt(d, activeFrame(path, d), s.hover[0], s.hover[1]) } : null)
    }
    const drag = s.drag
    if (!drag) {
      if (prevHover?.[0] !== s.hover?.[0] || prevHover?.[1] !== s.hover?.[1]) invalidate()
      return
    }
    switch (drag.kind) {
      case 'pan':
        setViewport({ zoom: drag.view.zoom, x: drag.view.x + sx - drag.sx, y: drag.view.y + sy - drag.sy })
        break
      case 'pick':
        pick(x, y, drag.secondary)
        break
      case 'stroke': {
        // Every sampled position of a fast stroke, not just the last one.
        const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : []
        const samples = events.length
          ? events.map((ev) => {
              const l = local(ev)
              return pixelAt(view, l.sx, l.sy)
            })
          : [[x, y] as [number, number]]
        let added = false
        for (const p of samples) {
          const last = drag.points[drag.points.length - 1]!
          if (last[0] === p[0] && last[1] === p[1]) continue
          drag.points.push([p[0], p[1]])
          added = true
        }
        if (added) rerender(drag)
        break
      }
      case 'shape':
        if (drag.b[0] !== x || drag.b[1] !== y || drag.constrain !== e.shiftKey || drag.center !== e.altKey) {
          drag.b = [x, y]
          drag.constrain = e.shiftKey
          drag.center = e.altKey
          rerender(drag)
        }
        break
      case 'select-rect':
        drag.b = [x, y]
        break
      case 'lasso': {
        const last = drag.points[drag.points.length - 1]!
        if (last[0] !== x || last[1] !== y) drag.points.push([x, y])
        break
      }
      case 'move': {
        const dx = x - drag.a[0]
        const dy = y - drag.a[1]
        if (dx !== drag.dx || dy !== drag.dy) {
          drag.dx = dx
          drag.dy = dy
          rerender(drag)
        }
        break
      }
    }
    invalidate()
  }

  const endDrag = (cancelled: boolean) => {
    const drag = state.current.drag
    if (!drag) return
    setDrag(null)
    finish(drag, cancelled)
    invalidate()
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const { sx, sy } = local(e)
    const v = viewport()
    // Trackpad two-finger scrolling pans; the mouse wheel and pinch zoom at the pointer.
    const trackpadPan = !e.ctrlKey && e.deltaMode === 0 && (Math.abs(e.deltaX) > 0.5 || (Math.abs(e.deltaY) < 40 && !Number.isInteger(e.deltaY)))
    if (e.shiftKey && !e.ctrlKey) {
      setViewport({ ...v, x: v.x - (e.deltaY || e.deltaX) })
      return
    }
    if (trackpadPan) {
      setViewport({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY })
      return
    }
    const { steps, rest } = wheelSteps(state.current.wheel, e.ctrlKey ? e.deltaY * 4 : e.deltaY)
    state.current.wheel = rest
    if (!steps) return
    let z = v.zoom
    for (let i = 0; i < Math.abs(steps); i++) z = nextZoom(z, steps > 0 ? 1 : -1)
    setViewport(zoomAt(v, snapZoom(z), sx, sy))
  }
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  })

  // Space held: pan with the left button.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && document.activeElement === canvasRef.current) {
        e.preventDefault()
        setSpace(true)
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    const blur = () => setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const onKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const s = state.current
    const d = doc()
    if (!d) return
    if (e.key === 'Escape' && s.drag) {
      e.preventDefault()
      endDrag(true)
      return
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const dir = arrows[e.key]
    if (dir && !e.altKey && !(e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      const step = e.shiftKey ? 8 : 1
      const sel = pixelView(path).selection
      if (sel && useStudio.getState().tool !== 'pencil') {
        // Nudge the selected pixels.
        const layer = drawable(d)
        if (!layer) return
        const frame = activeFrame(path, d)
        const base = d.cels[layer]?.[frame] ?? new Uint8Array(d.width * d.height)
        const data = moveSelected(base, sel, d.width, d.height, dir[0] * step, dir[1] * step, false)
        userSetCels(path, [{ layer, frame, data }], 'Nudge selection')
        setPixelView(path, { selection: shiftMask(sel, d.width, d.height, dir[0] * step, dir[1] * step) })
        return
      }
      const at = s.keyboard ?? s.hover ?? [Math.floor(d.width / 2), Math.floor(d.height / 2)]
      s.keyboard = [Math.max(0, Math.min(d.width - 1, at[0] + dir[0] * step)), Math.max(0, Math.min(d.height - 1, at[1] + dir[1] * step))]
      propsRef.current.onHover({ x: s.keyboard[0], y: s.keyboard[1], value: valueAt(d, activeFrame(path, d), s.keyboard[0], s.keyboard[1]) })
      invalidate()
      return
    }
    if (e.key === 'Enter' && s.keyboard && !s.drag) {
      e.preventDefault()
      const [x, y] = s.keyboard
      const drag = startAt(useStudio.getState().tool, x, y, { shiftKey: false, altKey: false })
      if (drag) {
        rerender(drag)
        finish(drag)
      }
      invalidate()
    }
  }

  const cursor = space || dragKind === 'pan' ? (dragKind === 'pan' ? 'grabbing' : 'grab') : tool === 'move' || dragKind === 'move' ? 'move' : 'crosshair'

  return (
    <div ref={wrapRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-app">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label={`Drawing canvas, ${docSize.replace('x', ' by ')} pixels. Arrow keys move a pixel cursor, Enter uses the tool there.`}
        aria-roledescription="pixel art canvas"
        className={cn('absolute inset-0 h-full w-full touch-none outline-none')}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => endDrag(false)}
        onPointerCancel={() => endDrag(true)}
        onLostPointerCapture={() => endDrag(false)}
        onPointerLeave={() => {
          state.current.hover = null
          propsRef.current.onHover(null)
          invalidate()
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          const d = doc()
          const { sx, sy } = local(e)
          const [x, y] = pixelAt(effective(), sx, sy)
          propsRef.current.onContextMenu?.(d && x >= 0 && y >= 0 && x < d.width && y < d.height ? { x, y } : null)
        }}
        onBlur={() => {
          state.current.keyboard = null
          invalidate()
        }}
      />
    </div>
  )
})
