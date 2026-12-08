/**
 * Keeping the Tuning panel (and its starred pill) off the game's own HUD
 * during Play and while paused.
 *
 * The game says where its UI draws (`ui-boxes`, runtime/hud-boxes.ts); the
 * panel then sits in the corner, and as far along that corner's side, that
 * covers the least of it. Calm on purpose:
 *   - a corner the user dragged the panel to is kept; when its HUD would be
 *     covered the panel only slides along that side, just far enough;
 *   - otherwise the nearest good corner wins, the remembered one first;
 *   - a new place must be clearly better than where it is (hysteresis), and
 *     nothing moves while the pointer is over the panel.
 */
import { create } from 'zustand'
import type { UiBox } from '@shared/play'
import { playStore } from '@/store/play'
import type { PanelCorner } from './describe'

interface HudState {
  /** What the game's UI draws now (null: the game has not said; editor-only or an older game page). */
  boxes: UiBox[] | null
  size: { width: number; height: number } | null
}

export const useHudStore = create<HudState>(() => ({ boxes: null, size: null }))

/** The game said where its UI draws (validated in play/protocol.ts). */
export function noteHudBoxes(boxes: UiBox[], size: { width: number; height: number }): void {
  useHudStore.setState({ boxes, size })
}

playStore.subscribe((state, previous) => {
  if (state.status === 'stopped' && previous.status !== 'stopped' && useHudStore.getState().boxes) useHudStore.setState({ boxes: null, size: null })
})

// --- where the panel goes ------------------------------------------------------------------------

export interface HudPlacement {
  corner: PanelCorner
  /** How far from its corner along the side (px), past HUD near the corner. */
  offset: number
  /** How much HUD it hides there (coverOf: 1 = one piece fully). */
  cover: number
}

export interface PlaceInput {
  view: { width: number; height: number }
  boxes: readonly UiBox[]
  panel: { width: number; height: number }
  /** Distance from the view's edges. */
  margin: number
  /** The remembered corner. */
  corner: PanelCorner
  /** The user dragged it there: only slide along that side. */
  chosen: boolean
  /** Where it is now (kept unless something is clearly better). */
  current: HudPlacement | null
  /** The panel may shrink (scroll) to this height to fit. */
  minHeight?: number
}

const CORNERS: readonly PanelCorner[] = ['br', 'tr', 'bl', 'tl']
/** Space kept around the game's UI. */
const PAD = 6
/** A new place must be at least this much better (cost units: 1 = one HUD piece hidden). */
const HYSTERESIS = 0.06
/** In a corner the user chose, hiding up to this much (a sliver of one piece) is fine; more and it slides along. */
const LIGHT = 0.15

function rectAt(input: PlaceInput, corner: PanelCorner, offset: number): { x: number; y: number; w: number; h: number } | null {
  const { view, panel, margin } = input
  const h = Math.min(panel.height, view.height - 2 * margin - offset)
  if (h < Math.min(panel.height, input.minHeight ?? 160)) return null
  const x = corner[1] === 'l' ? margin : view.width - margin - panel.width
  const y = corner[0] === 't' ? margin + offset : view.height - margin - offset - h
  return { x, y, w: panel.width, h }
}

/**
 * How much of the game's UI the rectangle hides: for each box the share of it that is under the
 * panel, added up (one fully hidden counter is 1; half of two is 1 too). Ranks places by what the
 * player loses, whatever the panel's own size.
 */
export function coverOf(rect: { x: number; y: number; w: number; h: number }, boxes: readonly UiBox[]): number {
  let hidden = 0
  for (const b of boxes) {
    const x0 = Math.max(rect.x, b.x)
    const y0 = Math.max(rect.y, b.y)
    const x1 = Math.min(rect.x + rect.w, b.x + b.width)
    const y1 = Math.min(rect.y + rect.h, b.y + b.height)
    if (x1 > x0 && y1 > y0) hidden += ((x1 - x0) * (y1 - y0)) / Math.max(1, b.width * b.height)
  }
  return hidden
}

/** Offsets worth trying in a corner: none, and just past each box in that corner's column. */
function offsetsFor(input: PlaceInput, corner: PanelCorner): number[] {
  const { view, panel, margin, boxes } = input
  const x0 = corner[1] === 'l' ? margin : view.width - margin - panel.width
  const x1 = x0 + panel.width
  const out = new Set<number>([0])
  for (const b of boxes) {
    if (b.x + b.width + PAD <= x0 || b.x - PAD >= x1) continue
    const past = corner[0] === 't' ? b.y + b.height + PAD - margin : view.height - (b.y - PAD) - margin
    if (past > 0 && past < view.height * 0.7) out.add(Math.ceil(past / 4) * 4)
  }
  return [...out].sort((a, b) => a - b)
}

function costOf(input: PlaceInput, corner: PanelCorner, offset: number, cover: number): number {
  // Hiding HUD matters most; then staying near the corner, then the remembered corner.
  return cover + (offset / Math.max(1, input.view.height)) * (input.chosen ? 0.3 : 0.2) + (corner === input.corner ? 0 : 0.1)
}

/** Where the panel goes over the running or paused game. */
export function placeAvoidingHud(input: PlaceInput): HudPlacement {
  const corners = input.chosen ? [input.corner] : [input.corner, ...CORNERS.filter((c) => c !== input.corner)]
  let best: HudPlacement & { cost: number } = { corner: input.corner, offset: 0, cover: 1, cost: Infinity }
  for (const corner of corners) {
    for (const offset of offsetsFor(input, corner)) {
      const rect = rectAt(input, corner, offset)
      if (!rect) continue
      const cover = coverOf(rect, input.boxes)
      const cost = costOf(input, corner, offset, cover)
      if (cost < best.cost - 1e-9) best = { corner, offset, cover, cost }
    }
  }
  if (best.cost === Infinity) return { corner: input.corner, offset: 0, cover: 0 }
  // In a corner the user chose, a light touch of HUD is fine: move only when it is covered heavily.
  if (input.chosen) {
    const home = rectAt(input, input.corner, 0)
    const homeCover = home ? coverOf(home, input.boxes) : 0
    if (homeCover <= LIGHT) return { corner: input.corner, offset: 0, cover: homeCover }
  }
  const current = input.current
  if (current && corners.includes(current.corner)) {
    const rect = rectAt(input, current.corner, current.offset)
    if (rect) {
      const cover = coverOf(rect, input.boxes)
      if (costOf(input, current.corner, current.offset, cover) <= best.cost + HYSTERESIS) return { corner: current.corner, offset: current.offset, cover }
    }
  }
  return { corner: best.corner, offset: best.offset, cover: best.cover }
}
