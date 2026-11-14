/**
 * Engine RPC for world building (the agent's `place_objects` tool): put
 * copies of reusable objects, models or Shapes into the live scene standing
 * on whatever is below them, scattered or at exact spots, in one undoable
 * step; or arrange existing objects (drop to ground, align, distribute,
 * save as reusable, unlink). Formats and examples: engine_reference("objects").
 */
import { z } from 'zod'

const xz = z.tuple([z.number(), z.number()])

export const worldRpcSchemas = {
  'world.place': z.strictObject({
    source: z.union([z.string().min(1).max(500), z.array(z.string().min(1).max(500)).min(1).max(20)]).optional()
      .describe('.object.json, Starter kit/<piece>.object.json, .glb or a Shape name; several mix'),
    points: z.array(xz).max(500).optional().describe('[x, z] spots'),
    scatter: z.strictObject({
      center: xz,
      radius: z.number().positive().max(5000),
      count: z.number().int().min(1).max(500),
      spacing: z.number().positive().max(500).optional(),
      seed: z.number().int().optional(),
    }).optional(),
    turn: z.number().min(0).max(360).optional().describe('Random turn range, degrees'),
    size: z.tuple([z.number().positive(), z.number().positive()]).optional(),
    lean: z.boolean().optional(),
    parent: z.string().min(1).optional(),
    arrange: z.strictObject({
      ids: z.array(z.string().min(1)).min(1).max(1000),
      do: z.enum(['ground', 'align', 'distribute', 'save', 'unlink']),
      axis: z.enum(['x', 'y', 'z']).optional(),
      edge: z.enum(['min', 'center', 'max']).optional(),
      file: z.string().min(1).max(500).optional(),
    }).optional(),
  }),
}

export interface PlacedReport {
  id: string
  name: string
  position: [number, number, number]
  /** What it stands on (entity name), or "ground". */
  on: string
}

export interface WorldRpcMethods {
  'world.place': {
    params: z.infer<(typeof worldRpcSchemas)['world.place']>
    result: { summary: string; placed: PlacedReport[]; file?: string }
  }
}
