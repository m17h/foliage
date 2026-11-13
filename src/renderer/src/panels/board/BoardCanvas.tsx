/**
 * The board canvas: pan and zoom, cards, arrows, sections, selection,
 * dragging, connecting and in-place editing.
 *
 * Rendering stays cheap with hundreds of cards: only cards and arrows in
 * view are mounted, cards are memoized (a drag re-renders the dragged cards
 * and the arrows, nothing else), and camera / drag updates are batched to
 * one per animation frame. The world is one CSS-transformed layer, so text
 * is rasterized at the current zoom and stays crisp.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowRightLeft,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Frame,
  GitBranch,
  LayoutGrid,
  Maximize,
  Minus,
  PencilLine,
  Plus,
  ScanSearch,
  Scissors,
  SquareDashedMousePointer,
  Sparkles,
  Tag,
  Trash,
  Wrench,
} from 'lucide-react'
import { BOARD_STATUSES, STATUS_INFO, findCard, type BoardDoc } from '@shared/board'
import { CARD_HEIGHT, CARD_WIDTH, cardRect, contentBounds, resolveLayout, sectionFrames, type Point, type SectionFrame } from '@shared/board-layout'
import { connect, disconnect, moveCards, reconnect, removeSections, updateCard, upsertSection } from '@shared/board-ops'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  CONSUME_ESCAPE_ATTR,
  IconButton,
  isMac,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { boardsStore, useBoardsStore } from '@/store/boards'
import { isTypingTarget } from '@/shell/shortcuts'
import {
  addConnectedCard,
  align,
  arrange,
  buildWithAi,
  commitText,
  commitTitle,
  copySelection,
  createCardAt,
  deleteBoardSelection,
  duplicateBoardSelection,
  groupIntoSection,
  mapOutWithAi,
  moveToSection,
  pasteAt,
  pasteData,
  requestChanges,
  selectAll,
  setStatus,
} from './actions'
import { CardView } from './CardView'
import {
  arrowBounds,
  arrowKey,
  cardAt,
  contains,
  fitRect,
  intersects,
  neighborCard,
  rectFromPoints,
  routeArrows,
  routeToPoint,
  toBoard,
  visibleRect,
  zoomAt,
  type Camera,
  type Side,
} from './geometry'
import { getBoardCanvasHandle, setBoardCanvasHandle, type BoardCanvasHandle } from './handle'
import { STATUS_ICONS, STATUS_KEYS, colorVar } from './status'

type Drag =
  | { kind: 'pending-move'; ids: string[]; start: Point; screen: Point; pointerId: number }
  | { kind: 'move'; ids: string[]; start: Point; delta: Point; pointerId: number; dropSection: string | null | undefined }
  | { kind: 'marquee'; start: Point; current: Point; additive: boolean; base: string[]; pointerId: number }
  | { kind: 'pan'; screen: Point; camera: Camera; pointerId: number }
  | { kind: 'connect'; from: string; side: Side; point: Point; target: string | null; pointerId: number }
  | { kind: 'reconnect'; arrow: { from: string; to: string }; end: 'from' | 'to'; point: Point; target: string | null; pointerId: number }

type MenuTarget =
  | { kind: 'card'; id: string }
  | { kind: 'arrow'; from: string; to: string }
  | { kind: 'section'; id: string }
  | { kind: 'canvas'; point: Point }

const DRAG_THRESHOLD = 4
/** The smallest zoom a board first opens at showing all of it (titles are enlarged below 50%); bigger boards open at their start, at READABLE_ZOOM. */
const MIN_FIT_ZOOM = 0.4
const READABLE_ZOOM = 0.8
const CULL_MARGIN = 240

export interface BoardCanvasProps {
  path: string
  doc: BoardDoc
  readOnly: boolean
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setSize((s) => (s.w === element.clientWidth && s.h === element.clientHeight ? s : { w: element.clientWidth, h: element.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

export function BoardCanvas({ path, doc, readOnly }: BoardCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const size = useSize(rootRef)
  const selection = useBoardsStore((s) => s.selection)
  const selectedArrow = useBoardsStore((s) => s.selectedArrow)
  const editing = useBoardsStore((s) => s.editing)
  const flashes = useBoardsStore((s) => s.flashes[path])
  const query = useBoardsStore((s) => s.query)
  const statusFilter = useBoardsStore((s) => s.statusFilter)

  // --- camera -------------------------------------------------------------------------
  const [camera, setCameraState] = useState<Camera | null>(() => boardsStore.getState().cameras[path] ?? null)
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  /** True until the user (or a command) moves the camera: the first view follows size changes (the screen settles beside the agent panel). */
  const autoView = useRef(camera === null)
  const frameRequest = useRef(0)
  const pendingCamera = useRef<Camera | null>(null)
  const setCamera = useCallback((next: Camera, immediate = false) => {
    pendingCamera.current = next
    if (immediate) {
      cancelAnimationFrame(frameRequest.current)
      frameRequest.current = 0
      setCameraState(next)
      return
    }
    if (frameRequest.current) return
    frameRequest.current = requestAnimationFrame(() => {
      frameRequest.current = 0
      if (pendingCamera.current) setCameraState(pendingCamera.current)
    })
  }, [])
  // Remember the camera per board (debounced).
  useEffect(() => {
    if (!camera) return
    const timer = setTimeout(() => boardsStore.getState().setCamera(path, camera), 250)
    return () => clearTimeout(timer)
  }, [camera, path])
  const animation = useRef(0)
  const animateTo = useCallback((target: Camera) => {
    autoView.current = false
    cancelAnimationFrame(animation.current)
    const from = cameraRef.current
    if (!from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setCamera(target, true)
      return
    }
    const start = performance.now()
    const duration = 260
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const e = 1 - Math.pow(1 - t, 3)
      // Interpolate zoom in log space so it feels even.
      const zoom = Math.exp(Math.log(from.zoom) + (Math.log(target.zoom) - Math.log(from.zoom)) * e)
      setCamera({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, zoom }, true)
      if (t < 1) animation.current = requestAnimationFrame(tick)
    }
    animation.current = requestAnimationFrame(tick)
  }, [setCamera])

  // --- layout ---------------------------------------------------------------------------
  const basePositions = useMemo(() => resolveLayout(doc), [doc])
  const basePositionsRef = useRef(basePositions)
  basePositionsRef.current = basePositions
  const [drag, setDragState] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const dragFrame = useRef(0)
  const setDrag = useCallback((next: Drag | null, immediate = false) => {
    dragRef.current = next
    if (immediate || !next) {
      cancelAnimationFrame(dragFrame.current)
      dragFrame.current = 0
      setDragState(next)
      return
    }
    if (dragFrame.current) return
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = 0
      setDragState(dragRef.current)
    })
  }, [])

  const positions = useMemo(() => {
    if (drag?.kind !== 'move' || (drag.delta[0] === 0 && drag.delta[1] === 0)) return basePositions
    const next = { ...basePositions }
    for (const id of drag.ids) {
      const p = basePositions[id]
      if (p) next[id] = [p[0] + drag.delta[0], p[1] + drag.delta[1]]
    }
    return next
  }, [basePositions, drag])
  const positionsRef = useRef(positions)
  positionsRef.current = positions
  const docRef = useRef(doc)
  docRef.current = doc

  const frames = useMemo(() => sectionFrames(doc, positions), [doc, positions])
  // Frames as drop targets while moving: computed without the cards being moved.
  const dropFrames = useMemo(() => {
    if (drag?.kind !== 'move') return null
    const moving = new Set(drag.ids)
    const rest = { ...basePositions }
    for (const id of moving) delete rest[id]
    return sectionFrames(doc, rest)
  }, [doc, basePositions, drag?.kind, drag?.kind === 'move' ? drag.ids : null])

  // First view of a board: everything when it fits at a usable size, otherwise the start of the flow at a readable size.
  useLayoutEffect(() => {
    if ((cameraRef.current && !autoView.current) || !size.w || !size.h) return
    const bounds = contentBounds(basePositionsRef.current, sectionFrames(docRef.current, basePositionsRef.current))
    if (!bounds) {
      setCamera({ x: size.w / 2, y: size.h / 2, zoom: 1 }, true)
      return
    }
    const fit = fitRect(bounds, size, 56, 1)
    if (fit.zoom >= MIN_FIT_ZOOM) {
      setCamera(fit, true)
      return
    }
    const zoom = READABLE_ZOOM
    const pad = 56
    const right = docRef.current.layout.direction === 'right'
    const centerX = size.w / 2 - (bounds.x + bounds.w / 2) * zoom
    const centerY = size.h / 2 - (bounds.y + bounds.h / 2) * zoom
    setCamera({
      zoom,
      x: right || bounds.w * zoom > size.w - 2 * pad ? pad - bounds.x * zoom : centerX,
      y: !right || bounds.h * zoom > size.h - 2 * pad ? pad - bounds.y * zoom : centerY,
    }, true)
    // Only size changes re-run it: edits to the board must never move the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, setCamera])

  const cam = camera ?? { x: 0, y: 0, zoom: 1 }

  // --- what is visible ---------------------------------------------------------------------
  const view = visibleRect(cam, size, CULL_MARGIN / cam.zoom)
  const viewKey = `${Math.floor(view.x / 200)},${Math.floor(view.y / 200)},${Math.ceil(view.w / 200)},${Math.ceil(view.h / 200)}`
  const editingCardId = editing?.cardId ?? null
  const visibleCards = useMemo(() => {
    const ids: string[] = []
    for (const card of doc.cards) {
      const p = positions[card.id]
      // The card being edited stays mounted even while the camera is still on its way to it.
      if (p && (card.id === editingCardId || intersects(cardRect(p), view))) ids.push(card.id)
    }
    return ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, positions, viewKey, editingCardId])

  const routes = useMemo(() => routeArrows(doc.arrows, positions, doc.layout.direction), [doc.arrows, doc.layout.direction, positions])
  const visibleArrows = useMemo(
    () => doc.arrows.filter((arrow) => {
      const route = routes.get(arrowKey(arrow))
      return route && intersects(arrowBounds(route), view)
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.arrows, routes, viewKey],
  )

  const selected = useMemo(() => new Set(selection), [selection])
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q && !statusFilter.length) return null
    const set = new Set<string>()
    for (const card of doc.cards) {
      if (statusFilter.length && !statusFilter.includes(card.status)) continue
      if (q && !`${card.title}\n${card.text}\n${card.kind ?? ''}\n${card.id}`.toLowerCase().includes(q)) continue
      set.add(card.id)
    }
    return set
  }, [doc.cards, query, statusFilter])

  // --- handle for the outside ----------------------------------------------------------------
  const pointerRef = useRef<Point | null>(null)
  const handle = useMemo<BoardCanvasHandle>(() => ({
    frame(ids, options = {}) {
      const element = rootRef.current
      if (!element) return
      const all = positionsRef.current
      const pick = ids?.length ? Object.fromEntries(ids.filter((id) => all[id]).map((id) => [id, all[id]!])) : all
      const bounds = contentBounds(pick, ids?.length ? [] : sectionFrames(docRef.current, all))
      if (!bounds) return
      const target = fitRect(bounds, { w: element.clientWidth, h: element.clientHeight }, 72, options.maxZoom ?? 1)
      autoView.current = false
      if (options.animate === false) setCamera(target, true)
      else animateTo(target)
    },
    reveal(id, attempt = 0) {
      const element = rootRef.current
      const p = positionsRef.current[id]
      const current = cameraRef.current
      // A card made a moment ago has no position until the next render.
      if (!p && attempt < 3) {
        requestAnimationFrame(() => handle.reveal(id, attempt + 1))
        return
      }
      if (!element || !p || !current) return
      const size = { w: element.clientWidth, h: element.clientHeight }
      const visible = visibleRect(current, size, -24 / current.zoom)
      if (contains(visible, p) && contains(visible, [p[0] + CARD_WIDTH, p[1] + CARD_HEIGHT])) return
      const zoom = current.zoom
      animateTo({ zoom, x: size.w / 2 - (p[0] + CARD_WIDTH / 2) * zoom, y: size.h / 2 - (p[1] + CARD_HEIGHT / 2) * zoom })
    },
    center() {
      const element = rootRef.current
      const current = cameraRef.current ?? { x: 0, y: 0, zoom: 1 }
      return toBoard(current, [(element?.clientWidth ?? 0) / 2, (element?.clientHeight ?? 0) / 2])
    },
    pointer: () => pointerRef.current,
    focus: () => rootRef.current?.focus({ preventScroll: true }),
  }), [animateTo, setCamera])
  useEffect(() => {
    setBoardCanvasHandle(handle)
    return () => setBoardCanvasHandle(null)
  }, [handle])

  // --- wheel: zoom and pan --------------------------------------------------------------------
  useEffect(() => {
    const element = rootRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (isTypingTarget(event.target) && (event.target as HTMLElement).scrollHeight > (event.target as HTMLElement).clientHeight) return
      event.preventDefault()
      const current = pendingCamera.current ?? cameraRef.current
      if (!current) return
      autoView.current = false
      cancelAnimationFrame(animation.current)
      const rect = element.getBoundingClientRect()
      const point: Point = [event.clientX - rect.left, event.clientY - rect.top]
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1
      const dx = event.deltaX * lines
      const dy = event.deltaY * lines
      // Pinch and Ctrl+wheel zoom; a mouse wheel (whole notches, no sideways part) zooms too; trackpads pan.
      const mouseWheel = event.deltaMode === 1 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY))
      if (event.ctrlKey || event.metaKey || (mouseWheel && !event.shiftKey)) {
        const factor = Math.exp(-dy * (event.ctrlKey && !mouseWheel ? 0.01 : 0.0015))
        setCamera(zoomAt(current, factor, point))
      } else if (event.shiftKey && dx === 0) {
        setCamera({ ...current, x: current.x - dy })
      } else {
        setCamera({ ...current, x: current.x - dx, y: current.y - dy })
      }
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [setCamera])

  // --- pointer --------------------------------------------------------------------------------
  const spaceHeld = useRef(false)
  const boardPoint = (event: { clientX: number; clientY: number }): Point => {
    const rect = rootRef.current!.getBoundingClientRect()
    return toBoard(cameraRef.current ?? cam, [event.clientX - rect.left, event.clientY - rect.top])
  }
  const screenPoint = (event: { clientX: number; clientY: number }): Point => {
    const rect = rootRef.current!.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }
  const order = useMemo(() => doc.cards.map((c) => c.id), [doc.cards])

  const commit = (label: string, change: (doc: BoardDoc) => BoardDoc) => {
    if (readOnly) return
    try {
      boardsStore.getState().commit(path, label, change)
    } catch {
      /* invalid edits are refused by the store */
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('[data-board-overlay]') || isTypingTarget(target)) return
    rootRef.current?.focus({ preventScroll: true })
    cancelAnimationFrame(animation.current)
    autoView.current = false
    const point = boardPoint(event)
    const store = boardsStore.getState()
    if (event.button === 1 || (event.button === 0 && spaceHeld.current)) {
      event.preventDefault()
      capturePointer(event)
      autoView.current = false
      setDrag({ kind: 'pan', screen: screenPoint(event), camera: cameraRef.current ?? cam, pointerId: event.pointerId }, true)
      return
    }
    if (event.button !== 0) return
    if (store.editing) store.setEditing(null)
    const additive = event.shiftKey || (isMac ? event.metaKey : event.ctrlKey)

    const handleEl = target.closest<HTMLElement>('[data-handle]')
    const cardEl = target.closest<HTMLElement>('[data-card-id]')
    const endEl = target.closest<HTMLElement>('[data-arrow-end]')
    const sectionEl = target.closest<HTMLElement>('[data-section-header]')
    if (endEl && !readOnly) {
      const [from, to] = endEl.dataset.arrow!.split('\u0000') as [string, string]
      capturePointer(event)
      setDrag({ kind: 'reconnect', arrow: { from, to }, end: endEl.dataset.arrowEnd as 'from' | 'to', point, target: null, pointerId: event.pointerId }, true)
      return
    }
    if (handleEl && cardEl && !readOnly) {
      capturePointer(event)
      setDrag({ kind: 'connect', from: cardEl.dataset.cardId!, side: handleEl.dataset.handle as Side, point, target: null, pointerId: event.pointerId }, true)
      return
    }
    if (cardEl) {
      const id = cardEl.dataset.cardId!
      let ids = store.selection
      if (additive) {
        ids = ids.includes(id) ? ids.filter((s) => s !== id) : [...ids, id]
        store.select(ids)
      } else if (!ids.includes(id)) {
        ids = [id]
        store.select(ids)
      }
      if (!readOnly && ids.includes(id)) {
        capturePointer(event)
        setDrag({ kind: 'pending-move', ids, start: point, screen: screenPoint(event), pointerId: event.pointerId }, true)
      }
      return
    }
    if (sectionEl) {
      const sectionId = sectionEl.dataset.sectionHeader!
      const ids = docRef.current.cards.filter((c) => c.section === sectionId).map((c) => c.id)
      store.select(additive ? [...new Set([...store.selection, ...ids])] : ids)
      if (!readOnly && ids.length) {
        capturePointer(event)
        setDrag({ kind: 'pending-move', ids, start: point, screen: screenPoint(event), pointerId: event.pointerId }, true)
      }
      return
    }
    if (target.closest('[data-arrow]')) return // arrows select on click
    capturePointer(event)
    setDrag({ kind: 'marquee', start: point, current: point, additive, base: additive ? store.selection : [], pointerId: event.pointerId }, true)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = boardPoint(event)
    pointerRef.current = point
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    switch (current.kind) {
      case 'pan': {
        const s = screenPoint(event)
        setCamera({ ...current.camera, x: current.camera.x + s[0] - current.screen[0], y: current.camera.y + s[1] - current.screen[1] })
        return
      }
      case 'pending-move': {
        const s = screenPoint(event)
        if (Math.hypot(s[0] - current.screen[0], s[1] - current.screen[1]) < DRAG_THRESHOLD) return
        setDrag({ kind: 'move', ids: current.ids, start: current.start, delta: [0, 0], pointerId: current.pointerId, dropSection: undefined }, true)
        return
      }
      case 'move': {
        const delta: Point = [Math.round(point[0] - current.start[0]), Math.round(point[1] - current.start[1])]
        // Dropping inside another section's frame moves the cards into it.
        const frame = (dropFrames ?? []).find((f) => contains(f, point))
        const own = new Set(current.ids.map((id) => findCard(docRef.current, id)?.section ?? null))
        const dropSection = frame ? (own.size === 1 && own.has(frame.id) ? undefined : frame.id) : undefined
        setDrag({ ...current, delta, dropSection })
        return
      }
      case 'marquee':
        setDrag({ ...current, current: point })
        return
      case 'connect': {
        const target = cardAt(positionsRef.current, order, point)
        setDrag({ ...current, point, target: target !== current.from ? target : null })
        return
      }
      case 'reconnect': {
        const target = cardAt(positionsRef.current, order, point)
        setDrag({ ...current, point, target })
      }
    }
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    setDrag(null, true)
    if (cancelled) return
    const store = boardsStore.getState()
    switch (current.kind) {
      case 'move': {
        if (current.delta[0] === 0 && current.delta[1] === 0) return
        const next: Record<string, Point> = {}
        for (const id of current.ids) {
          const p = basePositions[id]
          if (p) next[id] = [p[0] + current.delta[0], p[1] + current.delta[1]]
        }
        const ids = current.ids
        const dropSection = current.dropSection
        commit(ids.length === 1 ? 'Move card' : `Move ${ids.length} cards`, (d) => {
          let result = moveCards(d, next)
          if (dropSection) result = ids.reduce((acc, id) => updateCard(acc, id, { section: dropSection }), result)
          return result
        })
        return
      }
      case 'pending-move': {
        // A click on a selected card (no drag) selects just that card.
        const additive = event.shiftKey || (isMac ? event.metaKey : event.ctrlKey)
        const id = (event.target as HTMLElement).closest<HTMLElement>('[data-card-id]')?.dataset.cardId
        if (!additive && id && current.ids.length > 1) store.select([id])
        return
      }
      case 'marquee': {
        const rect = rectFromPoints(current.start, current.current)
        if (rect.w < 3 && rect.h < 3) {
          if (!current.additive) store.select([])
          store.selectArrow(null)
          return
        }
        const hit = docRef.current.cards.filter((c) => {
          const p = positionsRef.current[c.id]
          return p && intersects(cardRect(p), rect)
        }).map((c) => c.id)
        store.select([...current.base, ...hit])
        return
      }
      case 'connect': {
        if (current.target) {
          const from = current.from
          const to = current.target
          commit('Connect cards', (d) => connect(d, from, to))
          store.selectArrow({ from, to })
        } else {
          // Let go on empty space: a new card there, connected.
          const distance = Math.hypot(current.point[0] - (basePositions[current.from]?.[0] ?? 0), current.point[1] - (basePositions[current.from]?.[1] ?? 0))
          if (distance > 40) addConnectedCard(current.from, 'next', current.point)
        }
        return
      }
      case 'reconnect': {
        if (!current.target) return
        const next = current.end === 'from' ? { from: current.target, to: current.arrow.to } : { from: current.arrow.from, to: current.target }
        if (next.from === next.to) return
        commit('Reconnect arrow', (d) => reconnect(d, current.arrow, next))
        store.selectArrow(next)
      }
    }
  }

  // --- double-click: create / edit ----------------------------------------------------------------
  const [labelEdit, setLabelEdit] = useState<{ from: string; to: string } | null>(null)
  const [sectionEdit, setSectionEdit] = useState<string | null>(null)
  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return
    const target = event.target as HTMLElement
    if (target.closest('[data-board-overlay]') || isTypingTarget(target)) return
    const cardEl = target.closest<HTMLElement>('[data-card-id]')
    if (cardEl) {
      const id = cardEl.dataset.cardId!
      const part = target.closest<HTMLElement>('[data-card-part]')?.dataset.cardPart
      boardsStore.getState().select([id])
      boardsStore.getState().setEditing({ cardId: id, field: part === 'text' ? 'text' : 'title' })
      return
    }
    const arrowEl = target.closest<HTMLElement>('[data-arrow]')
    if (arrowEl) {
      const [from, to] = arrowEl.dataset.arrow!.split('\u0000') as [string, string]
      setLabelEdit({ from, to })
      return
    }
    const sectionEl = target.closest<HTMLElement>('[data-section-header]')
    if (sectionEl) {
      setSectionEdit(sectionEl.dataset.sectionHeader!)
      return
    }
    const point = boardPoint(event)
    const section = frames.find((f) => contains(f, point))?.id
    createCardAt(point, section ? { section } : {})
  }

  // --- keyboard -------------------------------------------------------------------------------------
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) return
    const store = boardsStore.getState()
    const mod = isMac ? event.metaKey : event.ctrlKey
    const ids = store.selection
    const single = ids.length === 1 ? ids[0]! : null
    const key = event.key
    const done = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (key === ' ' && !event.repeat) {
      spaceHeld.current = true
      rootRef.current?.setAttribute('data-panning', '')
      done()
      return
    }
    if (key === 'Escape') {
      if (ids.length || store.selectedArrow) {
        store.select([])
        store.selectArrow(null)
        done()
      }
      return
    }
    if (mod && key.toLowerCase() === 'a') return done(), selectAll()
    if (mod && key.toLowerCase() === 'c') return done(), void copySelection()
    if (mod && key.toLowerCase() === 'x' && !readOnly) return done(), void copySelection(true)
    if (mod && key.toLowerCase() === 'g' && !readOnly && ids.length) return done(), void groupIntoSection(ids)
    if (mod && (key === '=' || key === '+')) return done(), setCamera(zoomAt(cam, 1.2, [size.w / 2, size.h / 2]))
    if (mod && key === '-') return done(), setCamera(zoomAt(cam, 1 / 1.2, [size.w / 2, size.h / 2]))
    if (mod && key === '0') return done(), animateTo(zoomAt(cam, 1 / cam.zoom, [size.w / 2, size.h / 2]))
    if (mod || event.altKey) return
    if (key === 'f' || key === 'F') return done(), handle.frame(ids.length ? ids : undefined, { animate: true })
    if (readOnly) return
    if ((key === 'Delete' || key === 'Backspace') && (ids.length || store.selectedArrow)) return done(), deleteBoardSelection()
    if ((key === 'Enter' || key === 'F2') && single) return done(), store.setEditing({ cardId: single, field: 'title' })
    if (key === 'Tab' && single) return done(), void addConnectedCard(single, event.shiftKey ? 'branch' : 'next')
    if (STATUS_KEYS[key] && ids.length) return done(), setStatus(ids, STATUS_KEYS[key]!)
    if (key === 'n' || key === 'N') return done(), void createCardAt(pointerRef.current ?? handle.center())
    if (key.startsWith('Arrow') && single) {
      const dir = key.slice(5).toLowerCase() as 'left' | 'right' | 'up' | 'down'
      if (event.shiftKey) {
        const step = 16
        const d: Point = dir === 'left' ? [-step, 0] : dir === 'right' ? [step, 0] : dir === 'up' ? [0, -step] : [0, step]
        const p = positions[single]
        if (p) commit('Move card', (doc) => moveCards(doc, { [single]: [p[0] + d[0], p[1] + d[1]] }))
      } else {
        const next = neighborCard(positions, single, dir)
        if (next) {
          store.select([next])
          handle.reveal(next)
        }
      }
      return done()
    }
    if (key.startsWith('Arrow') && ids.length > 1 && event.shiftKey) {
      const dir = key.slice(5).toLowerCase()
      const step = 16
      const d: Point = dir === 'left' ? [-step, 0] : dir === 'right' ? [step, 0] : dir === 'up' ? [0, -step] : [0, step]
      const next: Record<string, Point> = {}
      for (const id of ids) if (positions[id]) next[id] = [positions[id]![0] + d[0], positions[id]![1] + d[1]]
      commit('Move cards', (doc) => moveCards(doc, next))
      return done()
    }
  }
  const onKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === ' ') {
      spaceHeld.current = false
      rootRef.current?.removeAttribute('data-panning')
    }
  }
  useEffect(() => {
    const release = () => {
      spaceHeld.current = false
      rootRef.current?.removeAttribute('data-panning')
    }
    window.addEventListener('blur', release)
    return () => window.removeEventListener('blur', release)
  }, [])

  // Paste: cards copied from a board, or text (a list becomes a chain).
  useEffect(() => {
    const element = rootRef.current
    if (!element) return
    const onPaste = (event: ClipboardEvent) => {
      if (readOnly || isTypingTarget(event.target)) return
      event.preventDefault()
      const point = pointerRef.current ?? handle.center()
      const clip = event.clipboardData?.getData('web application/x-agentic-board') || undefined
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (clip || text) pasteData(point, clip, text)
      else void pasteAt(point)
    }
    element.addEventListener('paste', onPaste)
    return () => element.removeEventListener('paste', onPaste)
  }, [handle, readOnly])

  // --- in-place editing callbacks (stable for memoized cards) ---------------------------------------------
  const onTitleDone = useCallback((id: string, text: string, next: 'next' | 'branch' | null) => {
    const finalId = commitTitle(id, text)
    const store = boardsStore.getState()
    if (finalId && next && findCard(selectDoc(path), finalId)?.title) {
      addConnectedCard(finalId, next)
      return
    }
    store.setEditing(null)
    rootRef.current?.focus({ preventScroll: true })
  }, [path])
  const onTextDone = useCallback((id: string, text: string) => {
    commitText(id, text)
    boardsStore.getState().setEditing(null)
    rootRef.current?.focus({ preventScroll: true })
  }, [])
  const onEditCancel = useCallback(() => {
    boardsStore.getState().setEditing(null)
  }, [])

  // --- context menu ---------------------------------------------------------------------------------
  const [menu, setMenu] = useState<MenuTarget>({ kind: 'canvas', point: [0, 0] })
  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (isTypingTarget(target)) return
    const store = boardsStore.getState()
    const cardEl = target.closest<HTMLElement>('[data-card-id]')
    const arrowEl = target.closest<HTMLElement>('[data-arrow]')
    const sectionEl = target.closest<HTMLElement>('[data-section-header]')
    if (cardEl) {
      const id = cardEl.dataset.cardId!
      if (!store.selection.includes(id)) store.select([id])
      setMenu({ kind: 'card', id })
    } else if (arrowEl) {
      const [from, to] = arrowEl.dataset.arrow!.split('\u0000') as [string, string]
      store.selectArrow({ from, to })
      setMenu({ kind: 'arrow', from, to })
    } else if (sectionEl) setMenu({ kind: 'section', id: sectionEl.dataset.sectionHeader! })
    else setMenu({ kind: 'canvas', point: boardPoint(event) })
  }

  // --- render -----------------------------------------------------------------------------------------
  const marquee = drag?.kind === 'marquee' ? rectFromPoints(drag.start, drag.current) : null
  const dropTarget = drag?.kind === 'connect' || drag?.kind === 'reconnect' ? drag.target : null
  const dragging = drag?.kind === 'move' ? new Set(drag.ids) : null
  const gridSize = 24 * cam.zoom * (cam.zoom < 0.5 ? 4 : 1)
  const relatedArrows = selected
  const editingId = editing?.cardId ?? null

  const tempArrow = (() => {
    if (drag?.kind === 'connect') {
      const from = positions[drag.from]
      if (!from) return null
      if (drag.target && positions[drag.target]) {
        const r = routeArrows([{ from: drag.from, to: drag.target }], { [drag.from]: from, [drag.target]: positions[drag.target]! }, doc.layout.direction)
        return r.values().next().value ?? null
      }
      return routeToPoint(cardRect(from), drag.point, doc.layout.direction)
    }
    if (drag?.kind === 'reconnect') {
      const fixed = drag.end === 'from' ? drag.arrow.to : drag.arrow.from
      const p = positions[fixed]
      if (!p) return null
      if (drag.target && positions[drag.target] && drag.target !== fixed) {
        const pair = drag.end === 'from' ? { from: drag.target, to: fixed } : { from: fixed, to: drag.target }
        const r = routeArrows([pair], { [fixed]: p, [drag.target]: positions[drag.target]! }, doc.layout.direction)
        return r.values().next().value ?? null
      }
      return routeToPoint(cardRect(p), drag.point, doc.layout.direction)
    }
    return null
  })()

  // Cards someone else changed recently that are out of view: offer to show them.
  const [recent, setRecent] = useState<string[]>([])
  const seenFlashes = useRef<Record<string, string> | undefined>(undefined)
  useEffect(() => {
    const previous = seenFlashes.current ?? {}
    seenFlashes.current = flashes
    const fresh = Object.keys(flashes ?? {}).filter((id) => !previous[id])
    if (!fresh.length) return
    setRecent((current) => [...new Set([...current, ...fresh])])
    const timer = setTimeout(() => setRecent((current) => current.filter((id) => !fresh.includes(id))), 15_000)
    return () => clearTimeout(timer)
  }, [flashes])
  const offscreen = recent.filter((id) => doc.cards.some((c) => c.id === id) && positions[id] && !intersects(cardRect(positions[id]!), visibleRect(cam, size)))

  const selectedArrowKey = selectedArrow ? arrowKey(selectedArrow) : null
  const selectedRoute = selectedArrowKey ? routes.get(selectedArrowKey) : undefined

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={rootRef}
          tabIndex={0}
          role="application"
          aria-roledescription="board"
          aria-label={`Board: ${doc.title}. Double-click to add a card.`}
          aria-activedescendant={selection.length === 1 && visibleCards.includes(selection[0]!) ? `board-card-${selection[0]}` : undefined}
          data-busy={drag && drag.kind !== 'pending-move' ? '' : undefined}
          data-zoom={cam.zoom < 0.28 ? 'tiny' : cam.zoom < 0.5 ? 'far' : undefined}
          className={cn(
            'board-canvas relative h-full w-full overflow-hidden outline-none select-none',
            drag?.kind === 'pan' ? 'cursor-grabbing' : 'data-panning:cursor-grab',
          )}
          style={{ backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => endDrag(event)}
          onPointerCancel={(event) => endDrag(event, true)}
          onPointerLeave={() => {
            if (!dragRef.current) pointerRef.current = null
          }}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onContextMenu={onContextMenu}
        >
          <div className="board-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}>
            {frames.map((frame) => (
              <SectionView
                key={frame.id}
                frame={frame}
                color={doc.sections.find((s) => s.id === frame.id)?.color}
                drop={drag?.kind === 'move' && drag.dropSection === frame.id}
                editing={sectionEdit === frame.id}
                onRename={(title) => {
                  setSectionEdit(null)
                  if (title.trim()) commit('Rename section', (d) => upsertSection(d, { id: frame.id, title: title.trim() }).doc)
                }}
              />
            ))}
            {drag?.kind === 'move' && drag.dropSection && dropFrames
              ? dropFrames.filter((f) => f.id === drag.dropSection).map((f) => (
                  <div key="drop" className="board-section" data-drop="" style={{ transform: `translate(${f.x}px, ${f.y}px)`, width: f.w, height: f.h }} />
                ))
              : null}
            <svg className="absolute top-0 left-0 overflow-visible" width={1} height={1} aria-hidden>
              {visibleArrows.map((arrow) => {
                const key = arrowKey(arrow)
                const route = routes.get(key)
                if (!route) return null
                const related = relatedArrows.has(arrow.from) || relatedArrows.has(arrow.to)
                const dim = matches !== null && !(matches.has(arrow.from) && matches.has(arrow.to))
                return (
                  <g
                    key={key}
                    className="board-arrow"
                    data-related={related ? '' : undefined}
                    data-selected={key === selectedArrowKey ? '' : undefined}
                    data-dim={dim ? '' : undefined}
                  >
                    <path d={route.path} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                    <path d={route.head} fill="currentColor" />
                    <path
                      d={route.path}
                      className="board-arrow-hit"
                      data-arrow={key}
                      vectorEffect="non-scaling-stroke"
                      onClick={(event) => {
                        event.stopPropagation()
                        boardsStore.getState().selectArrow({ from: arrow.from, to: arrow.to })
                      }}
                    />
                  </g>
                )
              })}
              {tempArrow ? (
                <g className="board-arrow" data-selected="">
                  <path d={tempArrow.path} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
                  <path d={tempArrow.head} fill="currentColor" />
                </g>
              ) : null}
            </svg>
            {visibleArrows.map((arrow) => {
              const key = arrowKey(arrow)
              const route = routes.get(key)
              const editingLabel = labelEdit !== null && arrowKey(labelEdit) === key
              if (!route || (!arrow.label && !editingLabel)) return null
              return (
                <ArrowLabel
                  key={key}
                  arrowId={key}
                  point={route.mid}
                  label={arrow.label ?? ''}
                  selected={key === selectedArrowKey}
                  dim={matches !== null && !(matches.has(arrow.from) && matches.has(arrow.to))}
                  editing={editingLabel}
                  onDone={(label) => {
                    setLabelEdit(null)
                    if (label !== (arrow.label ?? '')) commit(label ? 'Label arrow' : 'Remove arrow label', (d) => connect(d, arrow.from, arrow.to, label || null))
                    rootRef.current?.focus({ preventScroll: true })
                  }}
                />
              )
            })}
            {visibleCards.map((id) => {
              const card = doc.cards.find((c) => c.id === id)
              const p = positions[id]
              if (!card || !p) return null
              return (
                <CardView
                  key={id}
                  card={card}
                  x={p[0]}
                  y={p[1]}
                  selected={selected.has(id)}
                  dim={matches !== null && !matches.has(id)}
                  flash={flashes?.[id]}
                  editing={editingId === id ? editing!.field : null}
                  dropTarget={dropTarget === id}
                  dragging={dragging?.has(id) ?? false}
                  direction={doc.layout.direction}
                  query={query}
                  onTitleDone={onTitleDone}
                  onTextDone={onTextDone}
                  onEditCancel={onEditCancel}
                />
              )
            })}
            {selectedRoute && !readOnly && selectedArrow ? (
              <svg className="absolute top-0 left-0 overflow-visible" width={1} height={1}>
                {(['from', 'to'] as const).map((end) => {
                  const p = end === 'from' ? selectedRoute.start : selectedRoute.end
                  return (
                    <circle
                      key={end}
                      cx={p[0]}
                      cy={p[1]}
                      r={5 / cam.zoom}
                      className="board-arrow-end"
                      vectorEffect="non-scaling-stroke"
                      data-arrow={selectedArrowKey!}
                      data-arrow-end={end}
                    >
                      <title>{end === 'from' ? 'Drag to start this arrow from another card' : 'Drag to point this arrow at another card'}</title>
                    </circle>
                  )
                })}
              </svg>
            ) : null}
            {marquee ? (
              <div className="board-marquee" style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: marquee.w, height: marquee.h, borderWidth: 1 / cam.zoom }} />
            ) : null}
          </div>
          {offscreen.length && !editing ? (
            <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2" data-board-overlay>
              <button
                type="button"
                onClick={() => {
                  handle.frame(offscreen, { animate: true, maxZoom: 1 })
                  boardsStore.getState().select(offscreen)
                  setRecent([])
                }}
                className="flex h-7 items-center gap-1.5 rounded-full border border-accent-line bg-overlay pr-3 pl-2.5 text-xs text-fg shadow-popover transition-colors duration-100 hover:bg-hover"
              >
                <Sparkles size={13} strokeWidth={2} aria-hidden className="text-accent" />
                {offscreen.length === 1 ? '1 card changed out of view' : `${offscreen.length} cards changed out of view`}
                <span className="text-accent-hover">Show</span>
              </button>
            </div>
          ) : null}
          <div
            className="absolute right-3 bottom-3 z-10 flex items-center gap-0.5 rounded-lg border border-line bg-panel/95 p-0.5 shadow-popover"
            data-board-overlay
            onContextMenu={(event) => event.preventDefault()}
          >
            <IconButton label="Zoom out" icon={Minus} size="sm" variant="ghost" shortcut="Mod+-" onClick={() => animateTo(zoomAt(cam, 1 / 1.25, [size.w / 2, size.h / 2]))} />
            <button
              type="button"
              className="h-6 w-11 rounded-md text-center text-xs text-fg-muted tabular hover:bg-hover hover:text-fg"
              title="Zoom to 100%"
              aria-label={`Zoom ${Math.round(cam.zoom * 100)}%. Click for 100%.`}
              onClick={() => animateTo(zoomAt(cam, 1 / cam.zoom, [size.w / 2, size.h / 2]))}
            >
              {Math.round(cam.zoom * 100)}%
            </button>
            <IconButton label="Zoom in" icon={Plus} size="sm" variant="ghost" shortcut="Mod+=" onClick={() => animateTo(zoomAt(cam, 1.25, [size.w / 2, size.h / 2]))} />
            <IconButton label="Show all cards" icon={ScanSearch} size="sm" variant="ghost" shortcut="F" onClick={() => handle.frame(undefined, { animate: true })} />
          </div>
        </div>
      </ContextMenuTrigger>
      <BoardContextMenu target={menu} path={path} doc={doc} readOnly={readOnly} onEditLabel={setLabelEdit} onRenameSection={setSectionEdit} />
    </ContextMenu>
  )
}

function selectDoc(path: string): BoardDoc {
  return boardsStore.getState().files[path]?.doc ?? { format: 'agentic.board', version: 1, title: '', cards: [], arrows: [], sections: [], layout: { direction: 'right', cards: {} } }
}

// --- pieces -------------------------------------------------------------------------------------------------

function SectionView({
  frame,
  color,
  drop,
  editing,
  onRename,
}: {
  frame: SectionFrame
  color: string | undefined
  drop: boolean
  editing: boolean
  onRename(title: string): void
}) {
  return (
    <div
      className="board-section"
      data-drop={drop ? '' : undefined}
      style={
        {
          transform: `translate(${frame.x}px, ${frame.y}px)`,
          width: frame.w,
          height: frame.h,
          ...(color ? { '--section-color': colorVar(color as never) } : {}),
        } as React.CSSProperties
      }
    >
      <div
        data-section-header={frame.id}
        className="flex h-7 cursor-grab items-center gap-1.5 px-3 text-xs font-medium text-fg-muted active:cursor-grabbing"
        title="Drag to move the section. Double-click to rename."
      >
        {color ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: colorVar(color as never) }} /> : null}
        {editing ? (
          <input
            autoFocus
            defaultValue={frame.title}
            aria-label="Section name"
            {...{ [CONSUME_ESCAPE_ATTR]: '' }}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Enter') onRename(event.currentTarget.value)
              if (event.key === 'Escape') {
                event.preventDefault()
                onRename(frame.title)
              }
            }}
            onBlur={(event) => onRename(event.currentTarget.value)}
            className="h-5 min-w-0 flex-1 rounded-sm bg-raised px-1 text-xs text-fg shadow-[0_0_0_1px_var(--color-accent)] outline-none"
          />
        ) : (
          <span className="truncate">{frame.title}</span>
        )}
      </div>
    </div>
  )
}

function ArrowLabel({
  arrowId,
  point,
  label,
  selected,
  dim,
  editing,
  onDone,
}: {
  arrowId: string
  point: Point
  label: string
  selected: boolean
  dim: boolean
  editing: boolean
  onDone(label: string): void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  useLayoutEffect(() => {
    if (editing) {
      finished.current = false
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])
  const finish = (value: string) => {
    if (finished.current) return
    finished.current = true
    onDone(value.trim())
  }
  return (
    <div
      data-arrow={arrowId}
      className={cn(
        'absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-md border px-1.5 py-0.5 text-center text-xs leading-[14px]',
        editing ? 'z-10 w-56' : 'w-max max-w-[120px]',
        selected ? 'border-accent-line bg-overlay text-fg' : 'border-line bg-panel text-fg-muted',
        dim && 'opacity-25',
      )}
      style={{ left: point[0], top: point[1] }}
      onClick={(event) => {
        event.stopPropagation()
        const [from, to] = arrowId.split('\u0000') as [string, string]
        boardsStore.getState().selectArrow({ from, to })
      }}
    >
      {editing ? (
        <input
          ref={inputRef}
          defaultValue={label}
          placeholder="When does this way happen?"
          aria-label="Arrow label"
          maxLength={200}
          {...{ [CONSUME_ESCAPE_ATTR]: '' }}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') finish(event.currentTarget.value)
            if (event.key === 'Escape') {
              event.preventDefault()
              finish(label)
            }
          }}
          onBlur={(event) => finish(event.currentTarget.value)}
          className="w-full bg-transparent text-xs text-fg outline-none placeholder:text-fg-faint"
        />
      ) : (
        <span className="line-clamp-2 break-words" title={label}>{label}</span>
      )}
    </div>
  )
}

function BoardContextMenu({
  target,
  path,
  doc,
  readOnly,
  onEditLabel,
  onRenameSection,
}: {
  target: MenuTarget
  path: string
  doc: BoardDoc
  readOnly: boolean
  onEditLabel(arrow: { from: string; to: string }): void
  onRenameSection(id: string): void
}) {
  const selection = useBoardsStore((s) => s.selection)
  const commit = (label: string, change: (d: BoardDoc) => BoardDoc) => {
    try {
      boardsStore.getState().commit(path, label, change)
    } catch {
      /* refused */
    }
  }
  if (target.kind === 'canvas') {
    return (
      <ContextMenuContent className="min-w-56">
        <ContextMenuItem icon={Plus} shortcut="N" disabled={readOnly} onSelect={() => createCardAt(target.point)}>
          Add card here
        </ContextMenuItem>
        <ContextMenuItem icon={ClipboardPaste} shortcut="Mod+V" disabled={readOnly} onSelect={() => void pasteAt(target.point)}>
          Paste
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={SquareDashedMousePointer} shortcut="Mod+A" onSelect={selectAll}>
          Select all
        </ContextMenuItem>
        <ContextMenuItem icon={Maximize} shortcut="F" onSelect={() => requestAnimationFrame(() => frameAll())}>
          Show all cards
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={LayoutGrid} disabled={readOnly || !doc.cards.length}>
            Arrange the board
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onSelect={() => arrange('right')}>Left to right</ContextMenuItem>
            <ContextMenuItem onSelect={() => arrange('down')}>Top to bottom</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Sparkles} disabled={readOnly} onSelect={() => mapOutWithAi([])}>
          Ask AI to map out an idea…
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }
  if (target.kind === 'arrow') {
    const arrow = doc.arrows.find((a) => a.from === target.from && a.to === target.to)
    return (
      <ContextMenuContent className="min-w-52">
        <ContextMenuItem icon={Tag} disabled={readOnly} onSelect={() => onEditLabel(target)}>
          {arrow?.label ? 'Edit condition' : 'Add condition'}
        </ContextMenuItem>
        <ContextMenuItem
          icon={ArrowRightLeft}
          disabled={readOnly || doc.arrows.some((a) => a.from === target.to && a.to === target.from)}
          onSelect={() => commit('Reverse arrow', (d) => reconnect(d, target, { from: target.to, to: target.from }))}
        >
          Reverse direction
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash} danger shortcut="Delete" disabled={readOnly} onSelect={() => commit('Delete arrow', (d) => disconnect(d, [target]))}>
          Delete arrow
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }
  if (target.kind === 'section') {
    const ids = doc.cards.filter((c) => c.section === target.id).map((c) => c.id)
    return (
      <ContextMenuContent className="min-w-52">
        <ContextMenuItem icon={PencilLine} disabled={readOnly} onSelect={() => onRenameSection(target.id)}>
          Rename section
        </ContextMenuItem>
        <ContextMenuItem icon={SquareDashedMousePointer} onSelect={() => boardsStore.getState().select(ids)}>
          Select its cards
        </ContextMenuItem>
        <ContextMenuItem icon={Wrench} onSelect={() => buildWithAi(ids)} disabled={readOnly || !ids.length}>
          Build this section with AI
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash} danger disabled={readOnly} onSelect={() => commit('Remove section', (d) => removeSections(d, [target.id]))}>
          Remove section (keep cards)
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }
  const ids = selection.includes(target.id) ? selection : [target.id]
  const card = findCard(doc, target.id)
  const many = ids.length > 1
  return (
    <ContextMenuContent className="min-w-60">
      <ContextMenuItem icon={Wrench} onSelect={() => buildWithAi(ids)} disabled={readOnly}>
        {many ? `Build ${ids.length} cards with AI` : 'Build with AI'}
      </ContextMenuItem>
      {!many && (card?.status === 'built' || card?.status === 'changes') ? (
        <ContextMenuItem icon={Sparkles} disabled={readOnly || many} onSelect={() => requestChanges(target.id)}>
          Ask AI for changes…
        </ContextMenuItem>
      ) : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger icon={STATUS_ICONS[card?.status ?? 'idea']} disabled={readOnly}>
          Status
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {BOARD_STATUSES.map((status, i) => (
            <ContextMenuItem key={status} icon={STATUS_ICONS[status]} shortcut={String(i + 1)} onSelect={() => setStatus(ids, status)}>
              {STATUS_INFO[status].label}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {!many ? (
        <>
          <ContextMenuItem icon={PencilLine} shortcut="Enter" disabled={readOnly} onSelect={() => boardsStore.getState().setEditing({ cardId: target.id, field: 'title' })}>
            Edit title
          </ContextMenuItem>
          <ContextMenuItem icon={Plus} shortcut="Tab" disabled={readOnly} onSelect={() => addConnectedCard(target.id, 'next')}>
            Add card after
          </ContextMenuItem>
          <ContextMenuItem icon={GitBranch} shortcut="Shift+Tab" disabled={readOnly} onSelect={() => addConnectedCard(target.id, 'branch')}>
            Add another way here
          </ContextMenuItem>
        </>
      ) : (
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={LayoutGrid} disabled={readOnly}>
            Line up
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onSelect={() => align('row')}>In a row, evenly spaced</ContextMenuItem>
            <ContextMenuItem onSelect={() => align('column')}>In a column, evenly spaced</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => align('left')}>Left edges</ContextMenuItem>
            <ContextMenuItem onSelect={() => align('center')}>Centers (vertical line)</ContextMenuItem>
            <ContextMenuItem onSelect={() => align('top')}>Top edges</ContextMenuItem>
            <ContextMenuItem onSelect={() => align('middle')}>Middles (horizontal line)</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger icon={Frame} disabled={readOnly}>
          Section
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem shortcut="Mod+G" onSelect={() => groupIntoSection(ids)}>
            New section from {many ? 'these cards' : 'this card'}
          </ContextMenuItem>
          {doc.sections.length ? <ContextMenuSeparator /> : null}
          {doc.sections.map((section) => (
            <ContextMenuItem key={section.id} onSelect={() => moveToSection(ids, section.id)}>
              Move to “{section.title}”
            </ContextMenuItem>
          ))}
          {ids.some((id) => findCard(doc, id)?.section) ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => moveToSection(ids, null)}>Take out of its section</ContextMenuItem>
            </>
          ) : null}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuItem icon={Copy} shortcut="Mod+C" onSelect={() => void copySelection()}>
        Copy
      </ContextMenuItem>
      <ContextMenuItem icon={Scissors} shortcut="Mod+X" disabled={readOnly} onSelect={() => void copySelection(true)}>
        Cut
      </ContextMenuItem>
      <ContextMenuItem icon={CopyPlus} shortcut="Mod+D" disabled={readOnly} onSelect={duplicateBoardSelection}>
        Duplicate
      </ContextMenuItem>
      <ContextMenuItem icon={Trash} danger shortcut="Delete" disabled={readOnly} onSelect={deleteBoardSelection}>
        {many ? `Delete ${ids.length} cards` : 'Delete card'}
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

function frameAll() {
  getBoardCanvasHandle()?.frame(undefined, { animate: true })
}

/** Captures the pointer for a drag (synthetic or already released pointers cannot be captured; dragging still works). */
function capturePointer(event: ReactPointerEvent<HTMLElement>) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId)
  } catch {
    /* not an active pointer */
  }
}
