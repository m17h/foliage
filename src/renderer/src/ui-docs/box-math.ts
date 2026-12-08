/**
 * The geometry of moving and sizing a piece of game UI by hand (the paused
 * game's handles and Preview screens): snapping a dragged box to the view's
 * middle and edges, sizing it from the point it grows from so the corner
 * stays under the pointer, and turning a box back into a UI document's
 * place. Pure; view pixels throughout (x right, y down).
 */
import type { UiRect } from '@shared/play'
import { cssPixels, placeForRect, type PlaceContext, type UiAnchor } from '@runtime/gameplay/ui-style'
import type { UiPlace } from '@shared/ui-doc/format'

/** How close (px) a box edge or middle comes to a line before it snaps there. */
export const SNAP_PX = 6

export interface Guide {
  axis: 'x' | 'y'
  at: number
}

/** Where along each axis a piece stays put while it is sized: its start, middle or end. */
export type Side = 'start' | 'middle' | 'end'

/** The anchor's sides: "top-right" stays put at the top and the right. */
export function fixedSides(anchor: UiAnchor | 'auto' | undefined): { h: Side; v: Side } {
  const a = !anchor || anchor === 'auto' ? 'center' : anchor
  return {
    h: a.endsWith('left') ? 'start' : a.endsWith('right') ? 'end' : 'middle',
    v: a.startsWith('top') ? 'start' : a.startsWith('bottom') ? 'end' : 'middle',
  }
}

/** The corner the size handle sits on: away from the sides that stay put (the bottom right for most). */
export function handleCorner(sides: { h: Side; v: Side }): { right: boolean; bottom: boolean } {
  return { right: sides.h !== 'end', bottom: sides.v !== 'end' }
}

/** The box moved by a pointer, snapped to the view's middle and its edge margins (`pad`); `free`: no snapping (Ctrl). */
export function snapMove(rect: UiRect, view: { width: number; height: number }, pad: { x: number; y: number }, free = false): { rect: UiRect; guides: Guide[] } {
  if (free) return { rect, guides: [] }
  const guides: Guide[] = []
  const snapAxis = (pos: number, size: number, length: number, margin: number, axis: 'x' | 'y'): number => {
    // Candidates: its middle on the view's middle, its start on the margin, its end on the far margin.
    const options = [
      { at: length / 2, offset: size / 2 },
      { at: margin, offset: 0 },
      { at: length - margin, offset: size },
    ]
    let best: { at: number; offset: number; d: number } | null = null
    for (const o of options) {
      const d = Math.abs(pos + o.offset - o.at)
      if (d <= SNAP_PX && (!best || d < best.d)) best = { ...o, d }
    }
    if (!best) return pos
    guides.push({ axis, at: best.at })
    return best.at - best.offset
  }
  const x = snapAxis(rect.x, rect.width, view.width, pad.x, 'x')
  const y = snapAxis(rect.y, rect.height, view.height, pad.y, 'y')
  return { rect: { ...rect, x, y }, guides }
}

/** The point a box grows from (view px). */
export function fixedPoint(rect: UiRect, sides: { h: Side; v: Side }): { x: number; y: number } {
  const along = (start: number, size: number, side: Side) => (side === 'start' ? start : side === 'end' ? start + size : start + size / 2)
  return { x: along(rect.x, rect.width, sides.h), y: along(rect.y, rect.height, sides.v) }
}

/**
 * How much bigger (or smaller) a box is when its size handle is at `pointer`: measured from the point
 * it grows from along the line to the handle's corner, so the corner follows the pointer.
 */
export function scaleRatio(rect: UiRect, sides: { h: Side; v: Side }, pointer: { x: number; y: number }): number {
  const fixed = fixedPoint(rect, sides)
  const corner = handleCorner(sides)
  const cx = (corner.right ? rect.x + rect.width : rect.x) - fixed.x
  const cy = (corner.bottom ? rect.y + rect.height : rect.y) - fixed.y
  const length = cx * cx + cy * cy
  if (!(length > 0)) return 1
  const ratio = ((pointer.x - fixed.x) * cx + (pointer.y - fixed.y) * cy) / length
  return Math.max(0.05, ratio)
}

/** The box at `ratio` times its size, grown from its fixed point. */
export function scaledRect(rect: UiRect, sides: { h: Side; v: Side }, ratio: number): UiRect {
  const fixed = fixedPoint(rect, sides)
  const width = rect.width * ratio
  const height = rect.height * ratio
  const start = (f: number, size: number, side: Side) => (side === 'start' ? f : side === 'end' ? f - size : f - size / 2)
  return { x: start(fixed.x, width, sides.h), y: start(fixed.y, height, sides.v), width, height }
}

/** The width (px) a box gets from its width handle at `x`, keeping the side that stays put. */
export function widthAt(rect: UiRect, h: Side, x: number): number {
  const fixed = fixedPoint(rect, { h, v: 'start' }).x
  const width = h === 'start' ? x - fixed : h === 'end' ? fixed - x : 2 * Math.abs(x - fixed)
  return Math.max(8, width)
}

/** The box at a new width (from the width handle). */
export function widenedRect(rect: UiRect, h: Side, width: number): UiRect {
  const fixed = fixedPoint(rect, { h, v: 'start' }).x
  const x = h === 'start' ? fixed : h === 'end' ? fixed - width : fixed - width / 2
  return { ...rect, x, width }
}

/** How a UI document lays out in a view of this size and look (as its renderer measures: runtime/ui-doc/render.ts). */
export function docPlaceContext(width: number, height: number, pixel: boolean): PlaceContext {
  const unit = Math.max(2, Math.round(Math.max(1, Math.min(width || 960, height || 540)) / 180))
  return pixel ? { width, height, pad: `${unit * 4}px`, snap: unit } : { width, height, pad: '2.5%', snap: 1 }
}

/** The view's edge margins in px, for snapping. */
export function padPixels(ctx: PlaceContext): { x: number; y: number } {
  return { x: cssPixels(ctx.pad, ctx.width), y: cssPixels(ctx.pad, ctx.height) }
}

/** A top-level node dropped at `rect`: its anchor (the third of the view it is in) and shift there, at its size. It stays whole in the view. */
export function docPlaceForRect(rect: UiRect, ctx: PlaceContext, size: number): UiPlace {
  const width = Math.min(rect.width, ctx.width)
  const height = Math.min(rect.height, ctx.height)
  const box = { left: Math.max(0, Math.min(ctx.width - width, rect.x)), top: Math.max(0, Math.min(ctx.height - height, rect.y)), width, height }
  const place = placeForRect({ at: 'center' }, box, ctx, size)
  return { at: place.at === 'auto' ? 'center' : place.at, x: place.x, y: place.y, size }
}

/** A size setting after a drag of the size handle: rounded to a step, kept in range. */
export function steppedSize(start: number, ratio: number, step: number, min: number, max: number): number {
  const value = Math.round((start * ratio) / step) * step
  return Math.max(min, Math.min(max, Math.round(value * 1000) / 1000))
}
