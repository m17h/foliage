/**
 * Engine RPC for splat worlds (one method, `splat.world`, behind the AI's
 * splat tool): make a splat a level in one call, build or tune its
 * collision, add shaping edits, read what was found (floor, levels, size,
 * collision) and see the collision overlay. The same code as the editor's
 * "Play in it" section and shaping tools (renderer/src/splats/world, edit).
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'
import { EditOpSchema } from './edit-ops'

const vec3 = z.tuple([z.number(), z.number(), z.number()])

export const splatWorldRpcSchemas = {
  'splat.world': z.strictObject({
    entity: z.string().min(1).describe('The splat object'),
    action: z.enum(['make_level', 'collision', 'edit', 'info', 'view', 'straighten', 'size']),
    /** collision: settings to change (then it is rebuilt). */
    settings: z
      .strictObject({
        detail: z.number().min(0).max(1),
        ignoreAbove: z.number().positive().nullable(),
        solidity: z.number().min(0.05).max(0.95),
        holes: z.number().min(0).max(2),
        /** World direction of up (a floor's normal). */
        up: vec3,
        /** Invisible walls (world centre, full size, turn about up in degrees). */
        blockers: z.array(z.strictObject({ center: vec3, size: vec3, turn: z.number().optional() })).max(200),
        /** Footstep surfaces by region (world boxes). */
        surfaces: z.array(z.strictObject({ surface: z.string().min(1).max(40), center: vec3, size: vec3 })).max(100),
        /** Places with no collision (world spheres). */
        removed: z.array(z.strictObject({ center: vec3, radius: z.number().positive() })).max(2000),
      })
      .partial()
      .optional(),
    /** edit: ops appended to the splat's edits; shapes are in WORLD coordinates (converted to the file's frame). */
    ops: z.array(EditOpSchema).max(200).optional(),
    /** edit: remove every edit first. */
    clear: z.boolean().optional(),
    /** make_level: clean-up strength (0 = none, default 0.5); add a player (default true when there is none). */
    clean: z.number().min(0).max(1).optional(),
    player: z.boolean().optional(),
    /** size: two world points and their real distance (m). */
    points: z.tuple([vec3, vec3]).optional(),
    metres: z.number().positive().optional(),
    /** view: picture size. */
    size: z.number().int().min(256).max(1600).optional(),
  }),
}

export interface SplatWorldInfo {
  /** Plain words for the AI. */
  summary: string
  floor: { y: number; up: [number, number, number]; tilt: number; levels: { height: number; area: number }[]; top: number } | null
  collision: { triangles: number; cameraTriangles: number; ms: number; voxel: number; stale: boolean; from: 'built' | 'collider' | null } | null
  /** World box of the collision. */
  bounds: { min: [number, number, number]; max: [number, number, number] } | null
  edits: number
  player?: string | null
  picture?: EngineCapture
}

export interface SplatWorldRpcMethods {
  'splat.world': { params: z.infer<(typeof splatWorldRpcSchemas)['splat.world']>; result: SplatWorldInfo }
}
