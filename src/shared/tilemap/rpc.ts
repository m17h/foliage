/**
 * Engine RPC for tilemaps (the AI's tilemap_create, tilemap_edit and
 * tilemap_view). Everything runs in the live editor: changes appear at once
 * and are undoable like the user's own strokes. Coordinates are cells:
 * x right, y DOWN from the map's top-left cell (a cell is one meter).
 */
import { PaletteInputSchema } from '../kit2d/palette'
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'
import { LOOKS } from './format'
import { START_IDS } from './generate'
import { TilemapOpSchema } from './ops'

const cell = z.tuple([z.number(), z.number()])

export const tilemapRpcSchemas = {
  'tilemap.create': z.strictObject({
    start: z.enum(START_IDS).describe('Starting map'),
    name: z.string().min(1).max(80).optional(),
    size: z.tuple([z.number().int().min(16).max(4096), z.number().int().min(16).max(4096)]).optional().describe('[w, h] cells (1 m each)'),
    look: z.enum(LOOKS).optional().describe('classic 16 px or rich 32 px tiles (default: the camera\'s)'),
    seed: z.number().int().min(1).max(1e9).optional(),
    dress: z.boolean().optional().describe('Place 2D kit things on marked places (default true)'),
    rough: z.number().min(0).max(1).optional().describe('Side view: 0 long runs and ramps .. 1 more ledges, pits, jumps (default 0.5)'),
    edges: z.boolean().optional().describe('Side view: walls at both ends (default true)'),
    palette: PaletteInputSchema.optional().describe("The game's colors for built-in tiles and 2D kit things (as set_environment palette: a preset or colors), set first"),
  }),
  'tilemap.edit': z.strictObject({
    map: z.string().min(1).optional().describe('Entity id; omitted: the scene\'s tilemap'),
    ops: z.array(TilemapOpSchema).min(1).max(200).optional(),
    grow: z.strictObject({ left: z.number().int(), right: z.number().int(), top: z.number().int(), bottom: z.number().int() }).partial().optional().describe('Cells to add per side first (negative removes); painted cells stay put'),
    view: z.boolean().optional().describe('Return a picture after'),
  }),
  'tilemap.view': z.strictObject({
    map: z.string().min(1).optional(),
    region: z.tuple([z.number().int(), z.number().int(), z.number().int().min(1), z.number().int().min(1)]).optional().describe('[x, y, w, h] cells to zoom on'),
    probe: z.array(cell).max(40).optional().describe('Cells to report what is there'),
  }),
}

export interface TilemapRpcMethods {
  'tilemap.create': { params: z.infer<(typeof tilemapRpcSchemas)['tilemap.create']>; result: { summary: string; id: string; file: string; map: EngineCapture } }
  'tilemap.edit': { params: z.infer<(typeof tilemapRpcSchemas)['tilemap.edit']>; result: { summary: string; lines: string[]; map: EngineCapture | null } }
  'tilemap.view': { params: z.infer<(typeof tilemapRpcSchemas)['tilemap.view']>; result: { summary: string; caption: string; map: EngineCapture; probes: string[] } }
}
