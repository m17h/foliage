/**
 * The sheet editor's image canvas: zoomable and pannable, crisp pixels when
 * magnified, checkerboard behind transparency, frame boundaries and labels
 * drawn over the image, plus every pointer interaction (selecting frames,
 * adding them to an animation, drawing / moving / resizing free frames,
 * dragging the anchor). Row buttons ("make animation from this row") are
 * real buttons laid over the canvas.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Clapperboard } from 'lucide-react'
import type { FrameRect } from '@shared/sprite'
import { IconButton } from '@/components/ui'
import type { Rect } from '../sheet-analysis'
import {
  HANDLES,
  HANDLE_CURSORS,
  clampZoom,
  fitView,
  framesInRect,
  handlePoint,
  hitFrame,
  hitHandle,
  imageToScreen,
  moveRect,
  pivotFromPoint,
  pivotPoint,
  rectFromPoints,
  resizeRect,
  screenToImage,
  zoomAt,
} from '../sheet-geometry'
import type { Handle, View } from '../sheet-geometry'
import type { FramesMode } from '../sheet-model'

export type CanvasTool = 'frames' | 'pivot'

export interface CanvasProps {
  image: ImageBitmap
  frames: FrameRect[]
  mode: FramesMode
  /** Names of free frames (labels), by index. */
  names: readonly string[] | null
  empty: readonly boolean[] | null
  columns: number
  rows: number
  selection: readonly number[]
  /** Frames of the active animation in order. */
  animation: readonly number[]
  recording: boolean
  tool: CanvasTool
  /** Sheet pivot; free frames may override it. */
  view: View | null
  onViewChange: (view: View) => void
  onSize: (width: number, height: number) => void
  onSelect: (indices: number[], mode: 'replace' | 'add' | 'toggle' | 'range') => void
  onAppend: (indices: number[]) => void
  onCreateFrame: (rect: Rect) => void
  /** Live edits of a free frame's rectangle; `phase` brackets the gesture for undo. */
  onFrameRect: (index: number, rect: Rect, phase: 'begin' | 'live' | 'end') => void
  onPivot: (pivot: [number, number], phase: 'begin' | 'live' | 'end') => void
  onRowAnimation: (row: number) => void
  onHover?: (info: { x: number; y: number; frame: number } | null) => void
  onDeleteSelection: () => void
  onNudge: (dx: number, dy: number) => void
}

type Drag =
  | { kind: 'pan'; startX: number; startY: number; view: View }
  | { kind: 'marquee'; ax: number; ay: number; bx: number; by: number; append: boolean; additive: boolean }
  | { kind: 'create'; ax: number; ay: number; bx: number; by: number }
  | { kind: 'move'; index: number; start: Rect; ax: number; ay: number; moved: boolean; click: boolean; additive: boolean }
  | { kind: 'resize'; index: number; handle: Handle; start: Rect; ax: number; ay: number }
  | { kind: 'pivot'; frame: Rect }

const ACCENT = '#6e7bff'
const ACCENT_SOFT = 'rgba(110,123,255,0.22)'

let checkerPattern: { canvas: HTMLCanvasElement; dpr: number } | null = null
function checker(ctx: CanvasRenderingContext2D, dpr: number): CanvasPattern | null {
  if (!checkerPattern || checkerPattern.dpr !== dpr) {
    const size = Math.round(8 * dpr)
    const c = document.createElement('canvas')
    c.width = c.height = size * 2
    const g = c.getContext('2d')!
    g.fillStyle = '#1c1f25'
    g.fillRect(0, 0, size * 2, size * 2)
    g.fillStyle = '#272a31'
    g.fillRect(0, 0, size, size)
    g.fillRect(size, size, size, size)
    checkerPattern = { canvas: c, dpr }
  }
  return ctx.createPattern(checkerPattern.canvas, 'repeat')
}

export function SheetCanvas(props: CanvasProps) {
  const { image, frames, mode, names, empty, columns, rows, selection, animation, recording, tool, view } = props
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hover, setHover] = useState<{ sx: number; sy: number } | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [space, setSpace] = useState(false)
  const latest = useRef(props)
  latest.current = props

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const next = { width: el.clientWidth, height: el.clientHeight }
      setSize(next)
      latest.current.onSize(next.width, next.height)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Fit the image once the canvas has a size and no view was set yet.
  useEffect(() => {
    if (!view && size.width > 0) props.onViewChange(fitView(image.width, image.height, size.width, size.height))
  }, [view, size.width, size.height, image]) // eslint-disable-line react-hooks/exhaustive-deps

  const v = view ?? { zoom: 1, x: 0, y: 0 }
  const hoverImage = hover ? screenToImage(v, hover.sx, hover.sy) : null
  const hoverFrame = hoverImage ? hitFrame(frames, hoverImage.x, hoverImage.y) : -1
  const singleSelected = mode === 'list' && selection.length === 1 ? selection[0]! : -1

  // --- drawing ---------------------------------------------------------------------
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !size.width) return
    const dpr = window.devicePixelRatio || 1
    const pw = Math.round(size.width * dpr)
    const ph = Math.round(size.height * dpr)
    if (canvas.width !== pw) canvas.width = pw
    if (canvas.height !== ph) canvas.height = ph
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.width, size.height)

    const ix = v.x
    const iy = v.y
    const iw = image.width * v.zoom
    const ih = image.height * v.zoom
    // Checkerboard in device pixels so it stays a calm, fixed-size pattern at any zoom.
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const pattern = checker(ctx, dpr)
    if (pattern) ctx.fillStyle = pattern
    ctx.fillRect(Math.round(ix * dpr), Math.round(iy * dpr), Math.round(iw * dpr), Math.round(ih * dpr))
    ctx.restore()

    ctx.imageSmoothingEnabled = v.zoom < 1
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, ix, iy, iw, ih)

    const toScreen = (r: Rect) => {
      const a = imageToScreen(v, r.x, r.y)
      return { x: a.x, y: a.y, w: r.width * v.zoom, h: r.height * v.zoom }
    }
    const crisp = (n: number) => Math.round(n * dpr) / dpr + 0.5 / dpr

    if (mode !== 'whole') {
      // Darken what no frame uses (margins, spacing, leftovers).
      ctx.save()
      ctx.beginPath()
      ctx.rect(ix, iy, iw, ih)
      for (const f of frames) {
        const s = toScreen(f)
        ctx.rect(s.x, s.y, s.w, s.h)
      }
      ctx.fillStyle = 'rgba(8,9,12,0.55)'
      ctx.fill('evenodd')
      ctx.restore()
    }

    const animOrder = new Map<number, number[]>()
    animation.forEach((frame, position) => {
      const list = animOrder.get(frame)
      if (list) list.push(position + 1)
      else animOrder.set(frame, [position + 1])
    })
    const selected = new Set(selection)
    const labels = frames.length > 1
    ctx.font = '500 10px Inter Variable, Inter, system-ui, sans-serif'
    ctx.textBaseline = 'top'

    frames.forEach((f, i) => {
      const s = toScreen(f)
      if (s.x > size.width || s.y > size.height || s.x + s.w < 0 || s.y + s.h < 0) return
      if (empty?.[i]) {
        ctx.fillStyle = 'rgba(8,9,12,0.35)'
        ctx.fillRect(s.x, s.y, s.w, s.h)
      }
      const inAnim = animOrder.has(i)
      if (inAnim) {
        ctx.fillStyle = ACCENT_SOFT
        ctx.fillRect(s.x, s.y, s.w, s.h)
      }
      if (i === hoverFrame && !drag) {
        ctx.fillStyle = 'rgba(255,255,255,0.07)'
        ctx.fillRect(s.x, s.y, s.w, s.h)
      }
      if (mode !== 'whole' || selected.has(i)) {
        ctx.lineWidth = 1
        ctx.strokeStyle = inAnim ? 'rgba(132,144,255,0.9)' : i === hoverFrame ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.32)'
        ctx.strokeRect(crisp(s.x), crisp(s.y), Math.round(s.w * dpr) / dpr - 1 / dpr, Math.round(s.h * dpr) / dpr - 1 / dpr)
      }
      if (selected.has(i)) {
        ctx.lineWidth = 2
        ctx.strokeStyle = ACCENT
        ctx.strokeRect(s.x + 1, s.y + 1, s.w - 2, s.h - 2)
      }
      if (labels && s.w >= 26 && s.h >= 18) {
        const name = names?.[i]
        const text = name && s.w >= 70 ? `${i} ${name}` : String(i)
        const tw = Math.min(ctx.measureText(text).width, s.w - 8)
        ctx.fillStyle = 'rgba(0,0,0,0.6)'
        ctx.fillRect(s.x + 2, s.y + 2, tw + 6, 14)
        ctx.fillStyle = empty?.[i] ? 'rgba(231,233,238,0.45)' : 'rgba(231,233,238,0.92)'
        ctx.save()
        ctx.beginPath()
        ctx.rect(s.x + 2, s.y + 2, s.w - 4, 14)
        ctx.clip()
        ctx.fillText(text, s.x + 5, s.y + 4)
        ctx.restore()
      }
      const order = animOrder.get(i)
      if (order && s.w >= 18 && s.h >= 18) {
        const text = order.length > 3 ? `${order.slice(0, 3).join(',')}…` : order.join(',')
        const tw = ctx.measureText(text).width + 8
        const bx = s.x + s.w - tw - 3
        const by = s.y + s.h - 17
        ctx.fillStyle = ACCENT
        ctx.beginPath()
        ctx.roundRect(bx, by, tw, 14, 3)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.fillText(text, bx + 4, by + 2)
      }
    })

    // Anchor markers: on every frame with the anchor tool, else on the hovered / selected one.
    const anchorFrames = tool === 'pivot' ? frames.map((_, i) => i) : [...new Set([hoverFrame, ...selection])].filter((i) => i >= 0)
    for (const i of anchorFrames) {
      const f = frames[i]
      if (!f) continue
      const p = imageToScreen(v, pivotPoint(f, f.pivot).x, pivotPoint(f, f.pivot).y)
      const r = tool === 'pivot' ? 6 : 4
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#000000'
      ctx.beginPath()
      ctx.arc(p.x, p.y, r + 1, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = tool === 'pivot' ? '#f2b441' : 'rgba(242,180,65,0.85)'
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.moveTo(p.x - r - 3, p.y)
      ctx.lineTo(p.x + r + 3, p.y)
      ctx.moveTo(p.x, p.y - r - 3)
      ctx.lineTo(p.x, p.y + r + 3)
      ctx.stroke()
    }

    // Resize handles of the selected free frame.
    if (singleSelected >= 0 && tool === 'frames' && !recording) {
      const f = frames[singleSelected]
      if (f) {
        for (const handle of HANDLES) {
          const hp = handlePoint(f, handle)
          const p = imageToScreen(v, hp.x, hp.y)
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = ACCENT
          ctx.lineWidth = 1.5
          ctx.fillRect(p.x - 3.5, p.y - 3.5, 7, 7)
          ctx.strokeRect(p.x - 3.5, p.y - 3.5, 7, 7)
        }
      }
    }

    if (drag && (drag.kind === 'marquee' || drag.kind === 'create')) {
      const r = rectFromPoints(drag.ax, drag.ay, drag.bx, drag.by, { width: image.width, height: image.height })
      const s = toScreen(r)
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 1
      ctx.strokeStyle = ACCENT
      ctx.fillStyle = drag.kind === 'create' ? 'rgba(110,123,255,0.12)' : 'rgba(110,123,255,0.08)'
      ctx.fillRect(s.x, s.y, s.w, s.h)
      ctx.strokeRect(crisp(s.x), crisp(s.y), s.w, s.h)
      ctx.setLineDash([])
      if (drag.kind === 'create' && r.width > 0) {
        const text = `${r.width} × ${r.height}`
        ctx.fillStyle = 'rgba(0,0,0,0.7)'
        const tw = ctx.measureText(text).width + 8
        ctx.fillRect(s.x, s.y + s.h + 4, tw, 15)
        ctx.fillStyle = '#ffffff'
        ctx.fillText(text, s.x + 4, s.y + s.h + 6)
      }
    }
  })

  // --- pointer ---------------------------------------------------------------------------
  const local = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { sx: event.clientX - rect.left, sy: event.clientY - rect.top }
  }
  const bounds = { width: image.width, height: image.height }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    canvasRef.current?.focus({ preventScroll: true })
    const { sx, sy } = local(event)
    const p = screenToImage(v, sx, sy)
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.button === 1 || (event.button === 0 && (space || event.altKey))) {
      setDrag({ kind: 'pan', startX: sx, startY: sy, view: v })
      return
    }
    if (event.button !== 0) return
    const additive = event.shiftKey || event.ctrlKey || event.metaKey
    if (tool === 'pivot') {
      const index = hitFrame(frames, p.x, p.y)
      const frame = frames[index >= 0 ? index : 0]
      if (!frame) return
      props.onPivot(pivotFromPoint(frame, p.x, p.y), 'begin')
      setDrag({ kind: 'pivot', frame })
      return
    }
    if (recording) {
      setDrag({ kind: 'marquee', ax: p.x, ay: p.y, bx: p.x, by: p.y, append: true, additive })
      return
    }
    if (mode === 'list') {
      if (singleSelected >= 0) {
        const f = frames[singleSelected]!
        const hit = hitHandle(v, f, sx, sy)
        if (hit && hit !== 'move') {
          props.onFrameRect(singleSelected, f, 'begin')
          setDrag({ kind: 'resize', index: singleSelected, handle: hit, start: f, ax: p.x, ay: p.y })
          return
        }
      }
      const index = hitFrame(frames, p.x, p.y)
      if (index >= 0) {
        if (!additive && !selection.includes(index)) props.onSelect([index], 'replace')
        props.onFrameRect(index, frames[index]!, 'begin')
        setDrag({ kind: 'move', index, start: frames[index]!, ax: p.x, ay: p.y, moved: false, click: true, additive })
        return
      }
      setDrag({ kind: 'create', ax: p.x, ay: p.y, bx: p.x, by: p.y })
      return
    }
    setDrag({ kind: 'marquee', ax: p.x, ay: p.y, bx: p.x, by: p.y, append: false, additive })
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { sx, sy } = local(event)
    setHover({ sx, sy })
    const p = screenToImage(v, sx, sy)
    props.onHover?.({ x: Math.floor(p.x), y: Math.floor(p.y), frame: hitFrame(frames, p.x, p.y) })
    if (!drag) return
    switch (drag.kind) {
      case 'pan':
        props.onViewChange({ ...drag.view, x: drag.view.x + sx - drag.startX, y: drag.view.y + sy - drag.startY })
        break
      case 'marquee':
      case 'create':
        setDrag({ ...drag, bx: p.x, by: p.y })
        break
      case 'move': {
        const dx = p.x - drag.ax
        const dy = p.y - drag.ay
        if (!drag.moved && Math.hypot(dx * v.zoom, dy * v.zoom) < 3) break
        props.onFrameRect(drag.index, moveRect(drag.start, dx, dy, bounds), 'live')
        if (!drag.moved) setDrag({ ...drag, moved: true, click: false })
        break
      }
      case 'resize':
        props.onFrameRect(drag.index, resizeRect(drag.start, drag.handle, p.x - drag.ax, p.y - drag.ay, bounds), 'live')
        break
      case 'pivot':
        props.onPivot(pivotFromPoint(drag.frame, p.x, p.y), 'live')
        break
    }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drag
    setDrag(null)
    if (!current) return
    const { sx, sy } = local(event)
    const p = screenToImage(v, sx, sy)
    switch (current.kind) {
      case 'marquee': {
        const tiny = Math.hypot((current.bx - current.ax) * v.zoom, (current.by - current.ay) * v.zoom) < 3
        const picked = tiny
          ? (() => {
              const i = hitFrame(frames, p.x, p.y)
              return i >= 0 ? [i] : []
            })()
          : framesInRect(frames, rectFromPoints(current.ax, current.ay, current.bx, current.by, bounds))
        if (current.append) {
          if (picked.length) props.onAppend(picked)
        } else if (tiny && !picked.length) props.onSelect([], 'replace')
        else props.onSelect(picked, tiny && event.shiftKey ? 'range' : current.additive ? (tiny ? 'toggle' : 'add') : 'replace')
        break
      }
      case 'create': {
        const r = rectFromPoints(current.ax, current.ay, current.bx, current.by, bounds)
        if (r.width >= 2 && r.height >= 2 && Math.min(r.width, r.height) * v.zoom >= 4) props.onCreateFrame(r)
        else props.onSelect([], 'replace')
        break
      }
      case 'move':
        props.onFrameRect(current.index, frames[current.index] ?? current.start, 'end')
        if (current.click && current.additive) props.onSelect([current.index], 'toggle')
        else if (current.click) props.onSelect([current.index], 'replace')
        break
      case 'resize':
        props.onFrameRect(current.index, frames[current.index] ?? current.start, 'end')
        break
      case 'pivot':
        props.onPivot(pivotFromPoint(current.frame, p.x, p.y), 'end')
        break
    }
  }

  const onWheel = useCallback((event: WheelEvent) => {
    event.preventDefault()
    const { view: current, onViewChange } = latest.current
    if (!current) return
    const rect = canvasRef.current!.getBoundingClientRect()
    const sx = event.clientX - rect.left
    const sy = event.clientY - rect.top
    if (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      onViewChange({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY })
      return
    }
    const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0018))
    let zoom = clampZoom(current.zoom * factor)
    // Settle on whole zoom levels when magnified, so pixels stay equal squares.
    if (zoom > 1 && Math.abs(zoom - Math.round(zoom)) < 0.08) zoom = Math.round(zoom)
    onViewChange(zoomAt(current, zoom, sx, sy))
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [onWheel])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === ' ') {
      setSpace(true)
      event.preventDefault()
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length) {
      event.preventDefault()
      props.onDeleteSelection()
      return
    }
    const nudge: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const d = nudge[event.key]
    if (d && mode === 'list' && selection.length) {
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      props.onNudge(d[0] * step, d[1] * step)
    }
  }

  let cursor = 'default'
  if (drag?.kind === 'pan' || space) cursor = drag ? 'grabbing' : 'grab'
  else if (tool === 'pivot') cursor = 'crosshair'
  else if (recording) cursor = hoverFrame >= 0 ? 'copy' : 'crosshair'
  else if (mode === 'list' && hover) {
    const hit = singleSelected >= 0 ? hitHandle(v, frames[singleSelected]!, hover.sx, hover.sy) : null
    cursor = hit ? HANDLE_CURSORS[hit] : hoverFrame >= 0 ? 'move' : 'crosshair'
  }

  // Row buttons sit just left of the image, one per grid row that is tall enough on screen.
  const rowButtons =
    mode === 'grid' && columns > 0 && !recording && tool === 'frames'
      ? Array.from({ length: rows }, (_, row) => {
          const first = frames[row * columns]
          if (!first) return null
          const top = v.y + first.y * v.zoom
          const height = first.height * v.zoom
          if (height < 22 || top + height < 0 || top > size.height) return null
          const isEmpty = empty ? Array.from({ length: columns }, (_, c) => empty[row * columns + c] ?? true).every(Boolean) : false
          if (isEmpty) return null
          return { row, top: top + height / 2 - 12 }
        }).filter((r): r is { row: number; top: number } => r !== null)
      : []
  const rowLeft = Math.max(4, v.x - 30)

  return (
    <div ref={wrapRef} className="relative min-h-0 flex-1 overflow-hidden bg-app">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label="Sprite sheet image. Scroll to zoom, drag with the middle mouse button or hold Space to pan."
        className="absolute inset-0 outline-none"
        style={{ width: size.width, height: size.height, cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => {
          setHover(null)
          props.onHover?.(null)
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => event.key === ' ' && setSpace(false)}
        onBlur={() => setSpace(false)}
        onContextMenu={(event) => event.preventDefault()}
      />
      {rowButtons.map(({ row, top }) => (
        <div key={row} className="absolute" style={{ left: rowLeft, top }}>
          <IconButton
            label={`Make an animation from row ${row + 1}`}
            icon={Clapperboard}
            variant="subtle"
            tooltipSide="right"
            onClick={() => props.onRowAnimation(row)}
          />
        </div>
      ))}
    </div>
  )
}
