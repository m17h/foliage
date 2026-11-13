/**
 * Board view math with no DOM: camera transforms, arrow routing, hit tests.
 * Board units are CSS pixels at 100% zoom; screen points are relative to the
 * canvas element.
 */
import type { BoardArrow, BoardDirection } from '@shared/board'
import { CARD_HEIGHT, CARD_WIDTH, cardRect, type Point, type Rect } from '@shared/board-layout'

export interface Camera {
  /** Screen position of board (0, 0). */
  x: number
  y: number
  zoom: number
}

export const MIN_ZOOM = 0.15
export const MAX_ZOOM = 2.5

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

export function toBoard(camera: Camera, screen: Point): Point {
  return [(screen[0] - camera.x) / camera.zoom, (screen[1] - camera.y) / camera.zoom]
}

export function toScreen(camera: Camera, board: Point): Point {
  return [board[0] * camera.zoom + camera.x, board[1] * camera.zoom + camera.y]
}

/** Zooms by `factor` keeping the board point under `screen` in place. */
export function zoomAt(camera: Camera, factor: number, screen: Point): Camera {
  const zoom = clampZoom(camera.zoom * factor)
  const [bx, by] = toBoard(camera, screen)
  return { zoom, x: screen[0] - bx * zoom, y: screen[1] - by * zoom }
}

/** Camera showing `rect` centered in a viewport of `size`, with `padding` screen pixels around it. */
export function fitRect(rect: Rect, size: { w: number; h: number }, padding = 64, maxZoom = 1): Camera {
  const w = Math.max(1, size.w - padding * 2)
  const h = Math.max(1, size.h - padding * 2)
  const zoom = clampZoom(Math.min(maxZoom, w / Math.max(1, rect.w), h / Math.max(1, rect.h)))
  return {
    zoom,
    x: size.w / 2 - (rect.x + rect.w / 2) * zoom,
    y: size.h / 2 - (rect.y + rect.h / 2) * zoom,
  }
}

/** The board area visible through the viewport, grown by `margin` board units. */
export function visibleRect(camera: Camera, size: { w: number; h: number }, margin = 0): Rect {
  const [x, y] = toBoard(camera, [0, 0])
  return { x: x - margin, y: y - margin, w: size.w / camera.zoom + margin * 2, h: size.h / camera.zoom + margin * 2 }
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function contains(rect: Rect, p: Point): boolean {
  return p[0] >= rect.x && p[0] <= rect.x + rect.w && p[1] >= rect.y && p[1] <= rect.y + rect.h
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }
}

/** Card under a board point (topmost = last in the list). */
export function cardAt(positions: Record<string, Point>, order: readonly string[], p: Point): string | null {
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!
    const pos = positions[id]
    if (pos && contains(cardRect(pos), p)) return id
  }
  return null
}

// --- arrows --------------------------------------------------------------------------

export type Side = 'left' | 'right' | 'top' | 'bottom'

const NORMALS: Record<Side, Point> = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }
const OPPOSITE: Record<Side, Side> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

export interface ArrowGeometry {
  /** SVG path of the line (stops short of the target for the arrowhead). */
  path: string
  /** SVG path of the arrowhead triangle. */
  head: string
  start: Point
  end: Point
  /** Middle of the curve, where a label goes. */
  mid: Point
  fromSide: Side
  toSide: Side
}

/** Which sides an arrow leaves and enters by: horizontal unless the cards are mostly above / below each other. */
export function arrowSides(from: Rect, to: Rect, direction: BoardDirection): { fromSide: Side; toSide: Side } {
  const dx = to.x + to.w / 2 - (from.x + from.w / 2)
  const dy = to.y + to.h / 2 - (from.y + from.h / 2)
  // Gaps between the cards along each axis (negative when they overlap on that axis).
  const gapX = Math.abs(dx) - (from.w + to.w) / 2
  const gapY = Math.abs(dy) - (from.h + to.h) / 2
  // Prefer the board's flow direction when both fit.
  let horizontal: boolean
  // Going back against the flow onto another row (or column): leave across the flow, like a line break.
  if (direction === 'right' && dx < 0 && gapY > 0) horizontal = false
  else if (direction === 'down' && dy < 0 && gapX > 0) horizontal = true
  else if (gapX > 0 && gapY > 0) horizontal = direction === 'right' ? gapX * 1.5 >= gapY : gapX > gapY * 1.5
  else horizontal = gapX > gapY
  const fromSide: Side = horizontal ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top'
  return { fromSide, toSide: OPPOSITE[fromSide] }
}

/** Point on a side of a rect, `offset` along it from the middle. */
export function sidePoint(rect: Rect, side: Side, offset = 0): Point {
  switch (side) {
    case 'left':
      return [rect.x, rect.y + rect.h / 2 + offset]
    case 'right':
      return [rect.x + rect.w, rect.y + rect.h / 2 + offset]
    case 'top':
      return [rect.x + rect.w / 2 + offset, rect.y]
    case 'bottom':
      return [rect.x + rect.w / 2 + offset, rect.y + rect.h]
  }
}

const HEAD_LENGTH = 8
const HEAD_WIDTH = 4.5

const fmt = (n: number) => (Math.round(n * 10) / 10).toString()

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]
}

/**
 * A smooth curve from one side of `from` to the facing side of `to`, leaving
 * and entering at right angles. `fromOffset` / `toOffset` spread several
 * arrows along the same side.
 */
export function routeArrow(
  from: Rect,
  to: Rect,
  sides: { fromSide: Side; toSide: Side },
  fromOffset = 0,
  toOffset = 0,
): ArrowGeometry {
  const start = sidePoint(from, sides.fromSide, fromOffset)
  const tip = sidePoint(to, sides.toSide, toOffset)
  const n0 = NORMALS[sides.fromSide]
  const n1 = NORMALS[sides.toSide]
  const end: Point = [tip[0] + n1[0] * HEAD_LENGTH, tip[1] + n1[1] * HEAD_LENGTH]
  const distance = Math.hypot(end[0] - start[0], end[1] - start[1])
  const bend = Math.max(28, Math.min(180, distance * 0.45))
  const c0: Point = [start[0] + n0[0] * bend, start[1] + n0[1] * bend]
  const c1: Point = [end[0] + n1[0] * bend, end[1] + n1[1] * bend]
  const mid = cubic(start, c0, c1, end, 0.5)
  // Arrowhead: tip on the card's edge, pointing into it.
  const back: Point = [tip[0] + n1[0] * HEAD_LENGTH, tip[1] + n1[1] * HEAD_LENGTH]
  const px = -n1[1] * HEAD_WIDTH
  const py = n1[0] * HEAD_WIDTH
  const head = `M${fmt(tip[0])} ${fmt(tip[1])}L${fmt(back[0] + px)} ${fmt(back[1] + py)}L${fmt(back[0] - px)} ${fmt(back[1] - py)}Z`
  return {
    path: `M${fmt(start[0])} ${fmt(start[1])}C${fmt(c0[0])} ${fmt(c0[1])} ${fmt(c1[0])} ${fmt(c1[1])} ${fmt(end[0])} ${fmt(end[1])}`,
    head,
    start,
    end: tip,
    mid,
    fromSide: sides.fromSide,
    toSide: sides.toSide,
  }
}

/** A curve from a card side to a free point (while dragging out a new arrow). */
export function routeToPoint(from: Rect, point: Point, direction: BoardDirection): ArrowGeometry {
  const probe: Rect = { x: point[0] - 1, y: point[1] - 1, w: 2, h: 2 }
  const sides = arrowSides(from, probe, direction)
  return routeArrow(from, probe, sides)
}

const SLOT_SPACING = 14

/**
 * Geometry for every arrow, with arrows that share a side of a card spread
 * along it in the order of where they go, so branches fan out cleanly.
 */
export function routeArrows(
  arrows: readonly BoardArrow[],
  positions: Record<string, Point>,
  direction: BoardDirection,
): Map<string, ArrowGeometry> {
  const sides = new Map<string, { fromSide: Side; toSide: Side }>()
  const groups = new Map<string, { key: string; other: Point }[]>()
  const keyOf = (a: BoardArrow) => `${a.from}\u0000${a.to}`
  const center = (id: string): Point => [positions[id]![0] + CARD_WIDTH / 2, positions[id]![1] + CARD_HEIGHT / 2]
  for (const arrow of arrows) {
    const a = positions[arrow.from]
    const b = positions[arrow.to]
    if (!a || !b) continue
    const s = arrowSides(cardRect(a), cardRect(b), direction)
    const key = keyOf(arrow)
    sides.set(key, s)
    const out = `${arrow.from}|${s.fromSide}|out`
    const inc = `${arrow.to}|${s.toSide}|in`
    if (!groups.has(out)) groups.set(out, [])
    groups.get(out)!.push({ key, other: center(arrow.to) })
    if (!groups.has(inc)) groups.set(inc, [])
    groups.get(inc)!.push({ key, other: center(arrow.from) })
  }
  const offsets = new Map<string, { from: number; to: number }>()
  for (const [group, list] of groups) {
    const [, side, end] = group.split('|') as [string, Side, 'out' | 'in']
    const along = side === 'left' || side === 'right' ? 1 : 0
    list.sort((p, q) => p.other[along] - q.other[along])
    const max = (along === 1 ? CARD_HEIGHT : CARD_WIDTH) / 2 - 12
    const spacing = list.length > 1 ? Math.min(SLOT_SPACING, (max * 2) / (list.length - 1)) : 0
    list.forEach((item, i) => {
      const offset = (i - (list.length - 1) / 2) * spacing
      const current = offsets.get(item.key) ?? { from: 0, to: 0 }
      if (end === 'out') current.from = offset
      else current.to = offset
      offsets.set(item.key, current)
    })
  }
  const result = new Map<string, ArrowGeometry>()
  for (const arrow of arrows) {
    const key = keyOf(arrow)
    const s = sides.get(key)
    if (!s) continue
    const o = offsets.get(key) ?? { from: 0, to: 0 }
    result.set(key, routeArrow(cardRect(positions[arrow.from]!), cardRect(positions[arrow.to]!), s, o.from, o.to))
  }
  return result
}

/** Bounding box of an arrow's curve (approximate: its control polygon), for culling. */
export function arrowBounds(geometry: ArrowGeometry): Rect {
  const xs = [geometry.start[0], geometry.end[0], geometry.mid[0]]
  const ys = [geometry.start[1], geometry.end[1], geometry.mid[1]]
  const pad = 120
  const x = Math.min(...xs) - pad
  const y = Math.min(...ys) - pad
  return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad }
}

export const arrowKey = (arrow: { from: string; to: string }) => `${arrow.from}\u0000${arrow.to}`

/** Nearest card to `from` in a direction (arrow-key navigation). */
export function neighborCard(
  positions: Record<string, Point>,
  from: string,
  direction: 'left' | 'right' | 'up' | 'down',
): string | null {
  const origin = positions[from]
  if (!origin) return null
  const [ox, oy] = [origin[0] + CARD_WIDTH / 2, origin[1] + CARD_HEIGHT / 2]
  let best: string | null = null
  let bestScore = Infinity
  for (const [id, p] of Object.entries(positions)) {
    if (id === from) continue
    const dx = p[0] + CARD_WIDTH / 2 - ox
    const dy = p[1] + CARD_HEIGHT / 2 - oy
    const main = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy
    const cross = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx)
    // Only cards that are more in that direction than off to the side.
    if (main <= 8 || main < cross * 0.4) continue
    const score = main + cross * 2.5
    if (score < bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}
