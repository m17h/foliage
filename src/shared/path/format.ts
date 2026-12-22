/**
 * Paths: a route drawn in the world. A Path is an ordinary scene object with
 * a `path` component: ordered points in the object's own space (moving,
 * turning or scaling the object carries the whole route), open or closed
 * into a loop, joined by straight lines or a smooth curve through every
 * point. Moving platforms, patrolling enemies and game code follow it; the
 * user drags its points in the view.
 *
 *   "path": { "points": [[0, 0, 0], [4, 0, 0], [4, 0, -4]] }
 *   "path": { "points": [[0, 0, 0], [3, 2, 0], [6, 0, 0]], "curve": "smooth", "closed": true }
 *
 * 2D scenes use the XY plane (z 0); a point may be written [x, y] there.
 *
 * Old projects may already keep their own data under `path`: only a plain
 * object with a `points` list is read as a Path, anything else is left alone
 * as custom data (see `PathFieldSchema`).
 */
import { z } from 'zod'

export type PathPoint = [number, number, number]

export const PATH_CURVES = ['straight', 'smooth'] as const
export type PathCurveKind = (typeof PATH_CURVES)[number]

/** Most points a path may have. */
export const PATH_MAX_POINTS = 5000

/** Zod 4 numbers are finite already (no Infinity or NaN). */
const finite = z.number()

/** A point: [x, y, z], [x, y] (2D, z 0) or { x, y, z? }; always stored as [x, y, z]. */
const PointSchema = z
  .union([
    z.tuple([finite, finite, finite]),
    z.tuple([finite, finite]),
    z.object({ x: finite, y: finite, z: finite.optional() }),
  ])
  .transform((p): PathPoint => (Array.isArray(p) ? [p[0], p[1], p[2] ?? 0] : [p.x, p.y, p.z ?? 0]))

export const PathComponentSchema = z.looseObject({
  /** Points in the object's own space (meters), in order. */
  points: z.array(PointSchema).max(PATH_MAX_POINTS),
  /** Joins the last point back to the first: a loop. */
  closed: z.boolean().default(false),
  /** `straight` lines between the points, or a `smooth` curve through every point. */
  curve: z.enum(PATH_CURVES).default('straight'),
})
export type PathComponent = {
  points: PathPoint[]
  closed: boolean
  curve: PathCurveKind
  [extra: string]: unknown
}

/** True for a value meant as a Path (a plain object with a `points` list). */
export function looksLikePath(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as { points?: unknown }).points)
}

/**
 * The scene's `path` field: a Path is checked (its mistakes are reported);
 * anything that is not meant as one is kept untouched as custom data, so
 * projects that used the key for their own data keep loading.
 */
export const PathFieldSchema = z.unknown().transform((value, ctx) => {
  if (!looksLikePath(value)) return value
  const parsed = PathComponentSchema.safeParse(value)
  if (parsed.success) return parsed.data as PathComponent
  for (const issue of parsed.error.issues) ctx.issues.push({ ...issue, input: value } as never)
  return z.NEVER
})

/** The object's Path, or null when its `path` is missing or not a Path. */
export function pathOf(components: Record<string, unknown> | undefined | null): PathComponent | null {
  const value = components?.path
  if (!looksLikePath(value)) return null
  const parsed = PathComponentSchema.safeParse(value)
  return parsed.success ? (parsed.data as PathComponent) : null
}

/** A new path's starting shape: a short line along X (3D on the ground, 2D on the plane). */
export function defaultPath(mode: '2d' | '3d' = '3d', length = 4): PathComponent {
  const h = length / 2
  return mode === '2d'
    ? { points: [[-h, 0, 0], [0, length / 4, 0], [h, 0, 0]], closed: false, curve: 'straight' }
    : { points: [[-h, 0, 0], [0, 0, -length / 4], [h, 0, 0]], closed: false, curve: 'straight' }
}
