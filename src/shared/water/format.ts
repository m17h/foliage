/**
 * 2D water that is alive: reflections, a surface that waves, and what is
 * under it wobbling (see runtime/water). Two places hold the settings:
 *
 *   - a tile map's `water` (map file): its water tiles. Missing: the water
 *     draws exactly as it always did (no reflection, no waves);
 *   - a Water area object's `water` component: a rectangle of water for 2D
 *     scenes without tile maps (side view: the surface is its top edge;
 *     top-down: a region of water seen from above).
 *
 * Every setting is optional; a missing one takes the default below, so
 * `{}` is "water with the usual look". Settings are plain numbers 0..1
 * (sliders), a color and an effect, so the inspector shows them all and the
 * AI writes them as text.
 */
import { z } from 'zod'

const Hex = z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/, 'A color like "#3d7fc4"')
const Unit = z.number().min(0).max(1)

/** The settings both kinds of water share (all optional; see WATER_DEFAULTS). */
export const WaterSettingsShape = {
  /** Mirrors what is above it (side view) or what stands at its edge (top-down). */
  reflect: z.boolean().optional(),
  /** How strongly the reflection shows (0..1). */
  strength: Unit.optional(),
  /** How much the surface moves: 0 still, about 0.3 calm, about 0.8 lively. Side view. */
  waves: Unit.optional(),
  /** The water's color: reflections and depth are tinted toward it. */
  color: Hex.optional(),
  /** How clear it is: 1 crystal clear, 0 murky (what is under it fades into its color quickly). */
  clearness: Unit.optional(),
  /** How much the reflection ripples (0 a still mirror). */
  ripple: Unit.optional(),
  /** How far down the reflection reaches before it fades (side view; 0 just under the surface, 1 deep). */
  fade: Unit.optional(),
  /** How much what is under the surface wobbles. */
  wobble: Unit.optional(),
  /** Light dancing under the surface (caustics; 0 none). */
  shimmer: Unit.optional(),
  /** Effect played where something falls in fast (side view): an effect id or file; "" none. Default "water-splash". */
  splash: z.string().max(500).optional(),
  /** Top-down: drifting clouds reflect in it too. */
  sky: z.boolean().optional(),
}
export const WaterSettingsSchema = z.object(WaterSettingsShape)
export type WaterSettings = z.infer<typeof WaterSettingsSchema>

export interface ResolvedWater {
  reflect: boolean
  strength: number
  waves: number
  color: string
  clearness: number
  ripple: number
  fade: number
  wobble: number
  shimmer: number
  splash: string
  sky: boolean
}

export const WATER_DEFAULTS: ResolvedWater = {
  reflect: true,
  strength: 0.55,
  waves: 0.35,
  color: '#3f86c8',
  clearness: 0.7,
  ripple: 0.5,
  fade: 0.5,
  wobble: 0.4,
  shimmer: 0,
  splash: 'water-splash',
  sky: false,
}

/** The two presets the simple "Waves" control offers (the slider under More sets any value). */
export const WAVES_CALM = 0.35
export const WAVES_LIVELY = 0.8

/** Every setting, with defaults for the missing ones. */
export function resolveWater(settings: WaterSettings | undefined | null): ResolvedWater {
  const s = settings ?? {}
  const out = { ...WATER_DEFAULTS }
  for (const key of Object.keys(WATER_DEFAULTS) as (keyof ResolvedWater)[]) {
    const v = s[key]
    if (v !== undefined) (out as Record<string, unknown>)[key] = v
  }
  return out
}

export const WATER_VIEWS = ['side', 'top'] as const
export type WaterView = (typeof WATER_VIEWS)[number]

/**
 * A Water area object (`components.water`): a rectangle of water centered on
 * the object, `size` meters wide and high (times the object's scale). Side
 * view: the surface is its top edge. It is drawn in the object's layer.
 */
export const WaterAreaSchema = z.object({
  size: z.tuple([z.number().min(0.1).max(10000), z.number().min(0.1).max(10000)]).default([8, 3]),
  /** `side` (platformers: a surface at the top) or `top` (seen from above). */
  view: z.enum(WATER_VIEWS).default('side'),
  ...WaterSettingsShape,
})
export type WaterArea = z.infer<typeof WaterAreaSchema>

/** A new Water area: side view in a platformer, top-down in a scene where nothing falls. */
export function newWaterArea(view: WaterView): WaterArea {
  return view === 'top' ? { size: [6, 4], view: 'top' } : { size: [8, 3], view: 'side' }
}

/** The settings of a tile map or water area, without its own fields (size, view). */
export function waterSettingsOf(value: WaterSettings & { size?: unknown; view?: unknown }): WaterSettings {
  const { size: _size, view: _view, ...rest } = value
  return rest
}

/** Keys of the shared settings (for merges that keep hand-set values). */
export const WATER_SETTING_KEYS = Object.keys(WaterSettingsShape) as (keyof WaterSettings)[]
