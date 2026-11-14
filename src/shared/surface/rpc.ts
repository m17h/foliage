/**
 * Engine RPC for surfaces: the agent's `material_preview` (a picture of a
 * material on a sphere, a cube and a patch of ground under the scene's
 * light). Everything else about materials, layers and decals is plain
 * project files and scene components (engine_reference("materials")).
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'

export const surfaceRpcSchemas = {
  'material.preview': z.strictObject({
    material: z.string().min(1).max(500).describe('"builtin:<name>", a .material.json path or an image path'),
    view: z.enum(['set', 'sphere']).optional().describe('set (default): sphere, cube and ground; sphere: one ball'),
  }),
}

export interface SurfaceRpcMethods {
  'material.preview': { params: z.infer<(typeof surfaceRpcSchemas)['material.preview']>; result: { image: EngineCapture; problems: string[]; summary: string } }
}
