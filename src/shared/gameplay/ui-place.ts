/**
 * Where UI made by game code sits, set by hand: an object's `uiPlace`
 * component moves and sizes the elements its behaviors add with
 * `game.addUI`, without touching the code. Keys name the element as
 * "<Behavior>#<n>" (the behavior's n-th `game.addUI`, 0 first); the value is
 * a place like ScreenStyle's parts have: an anchor (the corner or edge it
 * grows from), a shift in % of the view (x right, y up) and a size.
 *
 *   "uiPlace": { "ScoreDisplay#0": { "at": "top-right", "x": -2, "y": 0, "size": 1.25 } }
 *
 * The game applies it as the CSS `translate` and `scale` properties, so the
 * code's own `transform` is kept (runtime/gameplay/ui-place.ts).
 */
import { z } from 'zod'

export const UI_PLACE_KEY = 'uiPlace'

/** Where a place grows from: a corner, the middle of an edge, or the middle (as ScreenStyle's anchors). */
export const UI_PLACE_ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export type UiPlaceAnchor = (typeof UI_PLACE_ANCHORS)[number]

export const UiPlaceSchema = z.object({
  /** The point it is sized around ("auto": its middle). */
  at: z.enum([...UI_PLACE_ANCHORS, 'auto']).default('auto'),
  /** Shift right, in % of the view's width. */
  x: z.number().min(-100).max(100).default(0),
  /** Shift up, in % of the view's height. */
  y: z.number().min(-100).max(100).default(0),
  /** Size (1: as the code made it). */
  size: z.number().min(0.1).max(10).default(1),
})
export type UiPlace = z.infer<typeof UiPlaceSchema>

/** "<Behavior>#<n>" -> place. */
export const UiPlaceComponentSchema = z.record(z.string().min(1).max(200), UiPlaceSchema)
export type UiPlaceComponent = z.infer<typeof UiPlaceComponentSchema>

/** The key of a behavior's n-th `game.addUI` element ("ScoreDisplay#0"). */
export function uiPlaceKey(behavior: string, index: number): string {
  return `${behavior}#${index}`
}

/** The places of an object's components, or null when it has none (or they are not valid). */
export function uiPlaceOf(components: Readonly<Record<string, unknown>> | undefined | null): UiPlaceComponent | null {
  const raw = components?.[UI_PLACE_KEY]
  if (!raw || typeof raw !== 'object') return null
  const parsed = UiPlaceComponentSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
