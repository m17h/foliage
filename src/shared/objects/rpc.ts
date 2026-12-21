/**
 * Engine RPC for world building (the agent's `place_objects` tool): put
 * copies of reusable objects, models or Shapes into the live scene standing
 * on whatever is below them, scattered or at exact spots, in one undoable
 * step; or arrange existing objects (drop to ground, align, distribute,
 * save as reusable, unlink, split a model into its pieces). Formats and examples: engine_reference("objects").
 */
import { z } from 'zod'

const xz = z.tuple([z.number(), z.number()])
const rect = z.tuple([z.number(), z.number(), z.number(), z.number()])

export const worldRpcSchemas = {
  'world.place': z.strictObject({
    source: z.union([z.string().min(1).max(500), z.array(z.string().min(1).max(500)).min(1).max(20)]).optional()
      .describe('.object.json, Starter kit/<piece>.object.json, .glb or a Shape name; in 2D also 2D kit/<id>, a .sprite.json, an image or builtin: art; several mix'),
    points: z.array(xz).max(500).optional().describe('[x, z] spots (2D: [x, y]; as many as sources: paired in order)'),
    scatter: z.strictObject({
      center: xz.optional(),
      radius: z.number().positive().max(5000).optional(),
      rect: rect.optional().describe('[x0, z0, x1, z1] (2D: [x0, y0, x1, y1]) instead of center and radius'),
      count: z.number().int().min(1).max(500),
      spacing: z.number().positive().max(500).optional(),
      seed: z.number().int().optional(),
    }).refine((s) => s.rect || (s.center && s.radius), 'scatter needs rect, or center and radius').optional(),
    avoid: z.array(z.union([rect, z.strictObject({ at: xz, radius: z.number().positive().max(5000) }), z.string().min(1)])).max(300).optional()
      .describe('Keep scattered things out of these: [x0, z0, x1, z1] rectangles, {at, radius} discs or entity ids (their footprint)'),
    solid: z.boolean().optional().describe('2D: give each a static collider (top-down: its base; side view: its frame)'),
    layer: z.string().min(1).optional().describe('2D layer id'),
    turn: z.number().min(0).max(360).optional().describe('Random turn range, degrees'),
    size: z.tuple([z.number().positive(), z.number().positive()]).optional(),
    lean: z.boolean().optional(),
    parent: z.string().min(1).optional(),
    arrange: z.strictObject({
      ids: z.array(z.string().min(1)).min(1).max(1000),
      do: z.enum(['ground', 'align', 'distribute', 'save', 'unlink', 'split']),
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
  /** Width, height and depth in meters (pieces of a split model). */
  size?: [number, number, number]
  /** What it stands on (entity name), or "ground". */
  on: string
}

export interface WorldRpcMethods {
  'world.place': {
    params: z.infer<(typeof worldRpcSchemas)['world.place']>
    result: { summary: string; placed: PlacedReport[]; file?: string }
  }
}
