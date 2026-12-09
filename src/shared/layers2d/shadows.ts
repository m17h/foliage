/**
 * Shadows from 2D light: the file format.
 *
 * Two kinds, both optional, both off in every scene made before them:
 *
 *   - Things that block light. With `environment.light2d.shadows.on`, walls
 *     and solid tiles of tile maps and sprites marked `occluder` stop 2D
 *     light, with soft edges that follow each light's softness. Each light
 *     can opt out (`light.shadows: false`); omitted, it casts. Shadows fall
 *     in lit layers that move with the world (depth "With the world").
 *   - Shadows that follow light. A sprite `shadow` with `mode: "lights"`
 *     leans away from the lights near it (up to three, blended) instead of
 *     sitting at a fixed offset: side view, a squashed contact shadow that
 *     slides and stretches along the ground; top-down, the art's silhouette
 *     cast away from each light. Works with or without the scene setting.
 *
 * The renderer is in runtime/render/layers2d (shadows2d.ts, cast-shadows.ts).
 */
import { z } from 'zod'

const Vec2 = z.tuple([z.number(), z.number()])

export const SHADOW_QUALITIES = ['auto', 'low', 'medium', 'high'] as const
export type ShadowQuality = (typeof SHADOW_QUALITIES)[number]

/** `environment.light2d.shadows`: walls, solid tiles and marked sprites block 2D light. */
export const Shadows2DSchema = z.object({
  /** Lights cast shadows from walls, solid tiles and sprites that block light. */
  on: z.boolean().default(true),
  /** How soft shadow edges are (0 crisp .. 1 very soft); each light's own softness adds to it. */
  softness: z.number().min(0).max(1).default(0.5),
  /**
   * How dark shadows are (0 .. 1): besides the light a blocker stops, this share of the scene's fill
   * light goes too in that light's shadow, most near the light, so shadows read in a dark scene with
   * a bright fill. 0: only the light itself is blocked.
   */
  darkness: z.number().min(0).max(1).default(0.75),
  /** Sharpness and how many lights cast at once; `auto` follows the scene's quality. */
  quality: z.enum(SHADOW_QUALITIES).default('auto'),
})
export type Shadows2D = z.infer<typeof Shadows2DSchema>

export const defaultShadows2d = (): Shadows2D => Shadows2DSchema.parse({})

export const SPRITE_SHADOW_MODES = ['drop', 'lights'] as const
export type SpriteShadowMode = (typeof SPRITE_SHADOW_MODES)[number]

/** Fields added to the sprite `shadow`. */
export const SpriteShadowModeShape = {
  /** `drop`: where `offset` says (default); `lights`: leans away from the lights near it. */
  mode: z.enum(SPRITE_SHADOW_MODES).optional(),
}

export const OCCLUDER_SHAPES = ['art', 'box'] as const
export type OccluderShape = (typeof OCCLUDER_SHAPES)[number]

/** A sprite that blocks 2D light (`sprite.occluder`). */
export const SpriteOccluderSchema = z.object({
  /** `art`: the art's own shape; `box`: a box at the bottom middle of the art (a trunk, a crate's base). */
  shape: z.enum(OCCLUDER_SHAPES).default('art'),
  /** Box: its width and height as parts of the art's frame (0..1). */
  size: Vec2.default([0.6, 0.3]),
})
export type SpriteOccluder = z.infer<typeof SpriteOccluderSchema>

/** Fields added to the sprite component. */
export const SpriteOccluderShape = {
  /** Blocks 2D light (when the scene's shadows are on). */
  occluder: SpriteOccluderSchema.optional(),
}

/** Fields added to the light component. */
export const LightShadowShape = {
  /** 2D: casts shadows from things that block light (when the scene's shadows are on). Omitted: it does. */
  shadows: z.boolean().optional(),
}

/** Fields added to `environment.light2d`. */
export const Light2DShadowShape = {
  shadows: Shadows2DSchema.optional(),
}

/** What one quality gives: lights that cast at once, mask size (texels on its long side), angles per light, steps along a ray. */
export interface ShadowBudget {
  lights: number
  mask: number
  angles: number
  steps: number
}

export const SHADOW_BUDGETS: Record<Exclude<ShadowQuality, 'auto'>, ShadowBudget> = {
  low: { lights: 3, mask: 384, angles: 256, steps: 128 },
  medium: { lights: 6, mask: 640, angles: 512, steps: 256 },
  high: { lights: 6, mask: 1024, angles: 1024, steps: 384 },
}

/** The budget for a scene's shadow quality and its own quality (`auto` follows the scene's). */
export function shadowBudget(quality: ShadowQuality | undefined, sceneQuality: 'low' | 'medium' | 'high'): ShadowBudget {
  const q = !quality || quality === 'auto' ? sceneQuality : quality
  return SHADOW_BUDGETS[q] ?? SHADOW_BUDGETS.medium
}

/** The scene's shadow settings when they are on, else null. */
export function sceneShadows(environment: { light2d?: { shadows?: Shadows2D } } | null | undefined): Shadows2D | null {
  const s = environment?.light2d?.shadows
  return s && s.on ? s : null
}

/**
 * Which way a 2D scene's shadows fall on the ground: `top` (seen from
 * above: sorted by where things stand, or nothing falls) or `side`
 * (platformers: gravity pulls down).
 */
export function groundOf(doc: { sort2d?: string; gravity?: readonly number[] }): 'side' | 'top' {
  if (doc.sort2d === 'feet') return 'top'
  const g = doc.gravity?.[1] ?? -9.81
  return g < -1e-6 ? 'side' : 'top'
}
