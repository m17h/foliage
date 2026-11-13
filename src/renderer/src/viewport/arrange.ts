/**
 * Bring forward / send backward for sprites (pure, unit tested).
 *
 * The model: Z is the layer (background, world, foreground ...), chosen
 * deliberately; `order` is the stacking inside a layer, and that is what
 * these commands change. Among sprites at the same Z the one with the higher
 * `order` is drawn in front (ties: later in the scene file is in front).
 *
 *   forward   in front of the next sprite of its layer that overlaps it and is in front of it
 *   backward  behind the next one that overlaps it and is behind it
 *   front     in front of everything in its layer
 *   back      behind everything in its layer
 *
 * The result is only the `order` values that change. When a sprite is
 * hidden by one on a nearer layer (a higher Z) `order` cannot help; that is
 * reported so the editor can say so instead of silently doing nothing.
 */
export type ArrangeDirection = 'forward' | 'backward' | 'front' | 'back'

export interface ArrangeItem {
  id: string
  /** World Z (the layer). */
  z: number
  order: number
  /** Position in the scene file: a later sprite is drawn in front of an earlier one at the same Z and order. */
  index: number
  /** World-space XY bounds. */
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface ArrangeResult {
  /** New `order` per sprite id (only those that change). */
  orders: Map<string, number>
  /** Ids of sprites (on other layers) that keep covering a moved sprite. */
  blockedBy: string[]
}

export const ORDER_LIMIT = 10000
const SAME_Z = 1e-6

function overlaps(a: ArrangeItem, b: ArrangeItem): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

/** Draw rank within a layer: higher is in front. */
function above(a: { order: number; index: number }, b: { order: number; index: number }): boolean {
  return a.order !== b.order ? a.order > b.order : a.index > b.index
}

const clampOrder = (v: number) => Math.max(-ORDER_LIMIT, Math.min(ORDER_LIMIT, Math.round(v)))

export function arrange(items: readonly ArrangeItem[], selected: ReadonlySet<string>, direction: ArrangeDirection): ArrangeResult {
  const orders = new Map<string, number>()
  const blocked = new Set<string>()
  // Live values: earlier moves are visible to later ones.
  const state = new Map(items.map((item) => [item.id, { ...item }]))
  const moving = items.filter((item) => selected.has(item.id)).map((item) => state.get(item.id)!)
  const sign = direction === 'forward' || direction === 'front' ? 1 : -1
  // Selected sprites keep their stacking among themselves: one step forward / backward moves the
  // leading one first; to front / back moves the trailing one first (each lands beyond the previous).
  const leadFirst = direction === 'forward' || direction === 'backward' ? sign : -sign
  moving.sort((a, b) => (above(a, b) ? -leadFirst : above(b, a) ? leadFirst : 0))

  for (const item of moving) {
    const layer = [...state.values()].filter((other) => other.id !== item.id && Math.abs(other.z - item.z) <= SAME_Z)
    let next: number | null = null
    if (direction === 'front' || direction === 'back') {
      const others = layer.filter((o) => !selected.has(o.id) || orders.has(o.id))
      if (others.length) {
        const extreme = sign > 0 ? Math.max(...others.map((o) => o.order)) : Math.min(...others.map((o) => o.order))
        const atExtreme = others.filter((o) => o.order === extreme)
        // Already strictly in front of (behind) all of them: nothing to do.
        const done = atExtreme.every((o) => (sign > 0 ? above(item, o) : above(o, item)))
        if (!done) next = extreme + sign
      }
    } else {
      const candidates = layer.filter((o) => overlaps(item, o) && !selected.has(o.id) && (sign > 0 ? above(o, item) : above(item, o)))
      if (candidates.length) {
        // The nearest one in the stacking direction.
        candidates.sort((a, b) => (above(a, b) ? sign : above(b, a) ? -sign : 0))
        next = candidates[0]!.order + sign
      }
    }
    if (next !== null) {
      next = clampOrder(next)
      if (next !== item.order) {
        item.order = next
        orders.set(item.id, next)
      }
    }
    if (sign > 0) {
      for (const other of state.values()) {
        if (other.id !== item.id && !selected.has(other.id) && other.z > item.z + SAME_Z && overlaps(item, other)) blocked.add(other.id)
      }
    }
  }
  return { orders, blockedBy: [...blocked] }
}
