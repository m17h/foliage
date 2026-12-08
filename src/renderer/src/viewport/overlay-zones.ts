/**
 * Where the floating things over the viewport sit, so that any combination
 * of them fits without overlapping or covering the work, from a wide window
 * down to a 320 px viewport:
 *
 *   top left       the tool rail (terrain, place brush, painting) or Repeat
 *   top center     one options bar (brush settings); it goes to the bottom
 *                  center when the top has no room
 *   top right      the axis gizmo (3D, 96 px)
 *   bottom left    the 2D zoom readout
 *   bottom center  "Editing <object>", drag hints, the empty-world card
 *   a corner       the Tuning panel (dragged there); a pill when the
 *                  viewport is narrow, until opened
 *
 * Everything is computed from the viewport's size and what is shown, by
 * `layoutZones` (pure, tested); components read it through `useZones`.
 * Toasts are the window's (bottom right); the Tuning panel steps over them
 * when it sits in that corner of the window.
 */
import { create } from 'zustand'

export type Corner = 'tl' | 'tr' | 'bl' | 'br'

/** Distances in CSS pixels. */
export const EDGE = 8
export const GAP = 8
export const RAIL_WIDTH = 36
export const GIZMO = 96
export const BAR_HEIGHT = 36
/** The 2D zoom readout (bottom left): about this big. */
export const ZOOM_READOUT = { width: 132, height: 22 }
/** Below this width the top bar shows its compact form (labels hidden, the rarer settings in More). */
export const BAR_FULL = 440
/** Below this the top has no room for a bar at all: it moves to the bottom. */
export const BAR_MIN = 250
/** Below this viewport width the Tuning panel starts as a pill. */
export const SLIDERS_NARROW = 600
export const SLIDERS_WIDTH = 264
export const SLIDERS_MARGIN = 12

export interface ZoneInput {
  width: number
  height: number
  /** The flat 2D view (no axis gizmo; a zoom readout bottom left). */
  flat: boolean
  /** What occupies the top left (a rail or the Repeat panel): its width and height, or null. */
  topLeft: { width: number; height: number } | null
  /** An options bar is shown. */
  bar: boolean
  /** Items at the bottom center, by name, with the width they need. */
  bottom: Record<string, number>
  /** The Tuning panel as shown: where and how big, or null. */
  sliders: { corner: Corner; width: number; height: number } | null
}

export interface BarPlacement {
  side: 'top' | 'bottom'
  left: number
  right: number
  compact: boolean
}

export interface BottomPlacement {
  left: number
  right: number
  /** Distance of the lowest item from the bottom edge. */
  bottom: number
}

export interface SlidersPlacement {
  top?: number
  bottom?: number
  left?: number
  right?: number
  maxWidth: number
  maxHeight: number
}

export interface Zones {
  bar: BarPlacement
  bottom: BottomPlacement
  /** Bottom offsets of the bottom-center items, stacked in the order given (first lowest). */
  stack: Record<string, number>
  sliders: SlidersPlacement
}

export function layoutZones(input: ZoneInput): Zones {
  const { width, height } = input
  const s = input.sliders
  // Top center: between the rail and the gizmo.
  const topLeftWidth = input.topLeft ? EDGE + input.topLeft.width + GAP : EDGE
  const topRight = input.flat ? EDGE : EDGE + GIZMO + GAP
  const topRoom = width - topLeftWidth - topRight
  const barOnTop = topRoom >= BAR_MIN

  // The Tuning panel: clear of the rail, the gizmo and the zoom readout.
  const sliders: SlidersPlacement = { maxWidth: Math.max(160, width - 2 * SLIDERS_MARGIN), maxHeight: Math.max(120, height - 2 * SLIDERS_MARGIN) }
  if (s) {
    const top = s.corner[0] === 't'
    const left = s.corner[1] === 'l'
    if (top) {
      sliders.top = SLIDERS_MARGIN
      // Under the gizmo (3D, top right); beside the rail (top left), or under the Repeat panel when it is wide.
      if (!left && !input.flat) sliders.top = EDGE + GIZMO + GAP
      if (left && input.topLeft) {
        if (input.topLeft.width <= RAIL_WIDTH + 4) sliders.left = EDGE + input.topLeft.width + GAP
        else sliders.top = EDGE + input.topLeft.height + GAP
      }
      // An options bar on top that reaches this corner: step under it.
      if (input.bar && barOnTop) {
        const barRight = width - topRight
        const panelLeft = left ? (sliders.left ?? SLIDERS_MARGIN) : width - SLIDERS_MARGIN - s.width
        if (panelLeft < barRight && topLeftWidth < panelLeft + s.width) sliders.top = Math.max(sliders.top ?? 0, EDGE + BAR_HEIGHT + GAP)
      }
    } else {
      sliders.bottom = SLIDERS_MARGIN
      // Over the 2D zoom readout.
      if (left && input.flat) sliders.bottom = EDGE + ZOOM_READOUT.height + GAP
    }
    if (left) sliders.left ??= SLIDERS_MARGIN
    else sliders.right = SLIDERS_MARGIN
    sliders.maxHeight = Math.max(120, height - (sliders.top ?? 0) - (sliders.bottom ?? 0) - SLIDERS_MARGIN)
  }

  // The bottom center: everything that sits there, plus the bar when it moved down.
  const items = Object.entries(input.bottom)
  if (input.bar && !barOnTop) items.unshift(['bar', Math.min(width - 2 * EDGE, BAR_FULL)])
  // What sits in the bottom corners: the zoom readout (2D) and a Tuning panel at the bottom.
  const blockers: Array<{ side: 'l' | 'r'; width: number; top: number }> = []
  if (input.flat) blockers.push({ side: 'l', width: EDGE + ZOOM_READOUT.width + GAP, top: EDGE + ZOOM_READOUT.height })
  if (s && s.corner[0] === 'b') blockers.push({ side: s.corner[1] as 'l' | 'r', width: (s.corner[1] === 'l' ? sliders.left! : sliders.right!) + s.width + GAP, top: sliders.bottom! + s.height })
  const left = Math.max(EDGE, ...blockers.filter((x) => x.side === 'l').map((x) => x.width))
  const right = Math.max(EDGE, ...blockers.filter((x) => x.side === 'r').map((x) => x.width))
  const widest = items.reduce((m, [, w]) => Math.max(m, w), 0)
  // No room between the corners: the bottom center steps over them and spans the whole width.
  const over = widest > width - left - right
  const bottom: BottomPlacement = over
    ? { left: EDGE, right: EDGE, bottom: Math.max(EDGE, ...blockers.map((x) => x.top + GAP)) }
    : { left, right, bottom: EDGE }
  const stack: Record<string, number> = {}
  let y = bottom.bottom
  for (const [name] of items) {
    stack[name] = y
    y += BAR_HEIGHT + GAP
  }
  // A short viewport where the stack reaches down from the rail: keep beside it.
  if (input.topLeft && items.length && height - y + GAP < EDGE + input.topLeft.height + GAP) bottom.left = Math.max(bottom.left, EDGE + input.topLeft.width + GAP)

  const bar: BarPlacement = barOnTop
    ? { side: 'top', left: topLeftWidth, right: topRight, compact: topRoom < BAR_FULL }
    : { side: 'bottom', left: bottom.left, right: bottom.right, compact: true }
  return { bar, bottom, stack, sliders }
}

// --- store ------------------------------------------------------------------------------------------

interface OverlayState {
  width: number
  height: number
  topLeft: Record<string, { width: number; height: number }>
  bars: Record<string, true>
  bottom: Record<string, number>
  sliders: ZoneInput['sliders']
}

export const overlayStore = create<OverlayState>(() => ({ width: 0, height: 0, topLeft: {}, bars: {}, bottom: {}, sliders: null }))

export function setViewportSize(width: number, height: number): void {
  const s = overlayStore.getState()
  if (s.width !== width || s.height !== height) overlayStore.setState({ width, height })
}

function setKey<K extends 'topLeft' | 'bars' | 'bottom'>(field: K, key: string, value: OverlayState[K][string] | null): void {
  const current = overlayStore.getState()[field] as Record<string, unknown>
  if (value === null ? !(key in current) : JSON.stringify(current[key]) === JSON.stringify(value)) return
  const next = { ...current }
  if (value === null) delete next[key]
  else next[key] = value
  overlayStore.setState({ [field]: next } as Partial<OverlayState>)
}

/** Registers something at the top left (a rail: 36 px wide; the Repeat panel: wider) while shown. */
export const occupyTopLeft = (key: string, size: { width: number; height: number } | null) => setKey('topLeft', key, size)
/** Registers an options bar while shown. */
export const occupyBar = (key: string, shown: boolean) => setKey('bars', key, shown ? true : null)
/** Registers an item at the bottom center (with the width it needs) while shown. */
export const occupyBottom = (key: string, width: number | null) => setKey('bottom', key, width)
export const occupySliders = (value: ZoneInput['sliders']) => {
  if (JSON.stringify(overlayStore.getState().sliders) !== JSON.stringify(value)) overlayStore.setState({ sliders: value })
}

/** Bottom-center items, lowest first. */
const BOTTOM_ORDER = ['edit-original', 'paint', 'hint', 'art-guess', 'empty-world']

export function zoneInput(state: OverlayState, flat: boolean): ZoneInput {
  const topLeft = Object.values(state.topLeft).reduce<{ width: number; height: number } | null>((m, r) => (m && m.width >= r.width ? m : r), null)
  const bottom: Record<string, number> = {}
  for (const key of [...BOTTOM_ORDER, ...Object.keys(state.bottom)]) if (key in state.bottom && !(key in bottom)) bottom[key] = state.bottom[key]!
  return { width: state.width, height: state.height, flat, topLeft, bar: Object.keys(state.bars).length > 0, bottom, sliders: state.sliders }
}
