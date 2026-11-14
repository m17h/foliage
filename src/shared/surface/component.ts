/**
 * The `surface` component: per-object surface settings, next to the object's
 * `mesh` or `model`.
 *
 *   "surface": {
 *     "materials": { "Body": "builtin:rusty-metal", "*": "builtin:mossy-stone" },
 *     "paint": { "file": "assets/paint/rock-1.paint.png", "rev": 3 },
 *     "ground": { "blend": 0.8, "darken": 0.6 }
 *   }
 *
 *   materials   model material overrides: the model's material slot name (as
 *               in the file; "*" for every slot) -> a Foliage material
 *   paint       the object's paint mask (four channels, one per "Painted"
 *               layer channel): an image in the project, written by the
 *               brush; `rev` counts strokes (undo restores the matching mask)
 *   ground      sits the object in the world: within `blend` meters of the
 *               terrain under it, it takes the terrain's colors (no hard line
 *               where rocks and walls meet the ground), and `darken` shades
 *               where it touches the ground
 */
import { z } from 'zod'

export const SurfacePaintSchema = z.object({
  file: z.string().min(1).max(500),
  rev: z.number().int().min(0).default(0),
})
export type SurfacePaint = z.infer<typeof SurfacePaintSchema>

export const SurfaceGroundSchema = z.object({
  /** Meters above the ground over which the object takes the ground's colors. */
  blend: z.number().min(0).max(20).default(0.8),
  /** Shade where it touches the ground, 0..1. */
  darken: z.number().min(0).max(1).default(0.6),
})
export type SurfaceGround = z.infer<typeof SurfaceGroundSchema>

export const SurfaceComponentSchema = z.object({
  materials: z.record(z.string().min(1).max(200), z.string().min(1).max(500)).optional(),
  paint: SurfacePaintSchema.optional(),
  ground: SurfaceGroundSchema.optional(),
  /** Things that move (bodies, characters, animated models) take no decals unless this is true (a sign painted on a moving platform). */
  decals: z.boolean().optional(),
})
export type SurfaceComponent = z.infer<typeof SurfaceComponentSchema>

export const SURFACE_KEY = 'surface'
export const DECAL_KEY = 'decal'

/** Folder of paint masks in a project. */
export const PAINT_FOLDER = 'assets/paint'
export const PAINT_SUFFIX = '.paint.png'
/** Side of a paint mask in pixels. */
export const PAINT_SIZE = 512

/** True when the component asks nothing of the object (it can be removed). */
export function isEmptySurface(surface: SurfaceComponent | undefined): boolean {
  return !surface || (!surface.paint && !surface.ground && !surface.decals && (!surface.materials || Object.keys(surface.materials).length === 0))
}

/** The override for a model material slot: the exact name, else "*". */
export function overrideFor(materials: Record<string, string> | undefined, slot: string): string | null {
  if (!materials) return null
  return materials[slot] ?? materials['*'] ?? null
}
