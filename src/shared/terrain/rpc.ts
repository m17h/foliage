/**
 * Engine RPC for terrains (the agent's terrain_create, terrain_edit and
 * terrain_view tools). Everything runs in the live editor: changes appear
 * at once and are undoable like the user's own strokes.
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'
import { TERRAIN_STARTS } from './generate'
import { TerrainOpSchema } from './ops'
import type { TerrainDoc } from './format'
import type { TerrainData } from './data'

const point = z.tuple([z.number(), z.number()])
export const MAP_KINDS = ['height', 'paint', 'scatter'] as const

export const terrainRpcSchemas = {
  'terrain.create': z.strictObject({
    start: z.enum(TERRAIN_STARTS).describe('hills, island, valley (with a river bed), mountains or flat'),
    name: z.string().min(1).max(80).optional(),
    size: z.number().min(64).max(4096).optional().describe('Side in meters (default 512); above 2048 the detail is 2 m'),
    seed: z.number().int().min(1).max(1e9).optional(),
    height: z.number().min(0).max(3000).optional().describe('How tall the land gets, meters'),
    position: z.tuple([z.number(), z.number(), z.number()]).optional().describe('World position of the center'),
    paint: z.boolean().optional().describe('Paint by the default rules (default true)'),
    scatter: z.boolean().optional().describe('Plant trees, rocks, grass by the default rules (default true)'),
  }),
  'terrain.edit': z.strictObject({
    terrain: z.string().min(1).optional().describe('Entity id; omitted: the scene\'s terrain'),
    ops: z.array(TerrainOpSchema).min(1).max(60),
    view: z.enum(MAP_KINDS).optional().describe('Return this map afterwards'),
  }),
  'terrain.view': z.strictObject({
    terrain: z.string().min(1).optional(),
    kind: z.enum(MAP_KINDS).optional(),
    region: z.strictObject({ min: point, max: point }).optional().describe('World [x, z] corners to zoom on'),
    size: z.number().int().min(128).max(1536).optional(),
    probe: z.array(point).max(40).optional().describe('World [x, z] points to report height, slope and paint at'),
  }),
}

export interface TerrainProbe {
  x: number
  z: number
  height: number
  slope: number
  layer: string
  underwater: boolean
}

export interface TerrainRpcMethods {
  'terrain.create': { params: z.infer<(typeof terrainRpcSchemas)['terrain.create']>; result: { summary: string; id: string; file: string; map: EngineCapture } }
  'terrain.edit': { params: z.infer<(typeof terrainRpcSchemas)['terrain.edit']>; result: { summary: string; lines: string[]; map: EngineCapture | null } }
  'terrain.view': { params: z.infer<(typeof terrainRpcSchemas)['terrain.view']>; result: { summary: string; caption: string; map: EngineCapture; probes: TerrainProbe[] } }
}

/** Plain facts about a terrain for the agent (world coordinates). */
export function terrainSummary(name: string, id: string, file: string, doc: TerrainDoc, data: TerrainData, origin: readonly [number, number, number]): string {
  const [ox, oy, oz] = origin
  const [lo, hi] = data.heightBounds()
  const counts = new Map<string, number>()
  for (const o of data.allObjects()) counts.set(o.type, (counts.get(o.type) ?? 0) + 1)
  const r = (v: number) => Math.round(v * 10) / 10
  return [
    `Terrain "${name}" (entity ${id}, file ${file}): ${doc.size} m square, a sample every ${r(data.cell)} m, world x ${r(ox - data.half)}..${r(ox + data.half)}, z ${r(oz - data.half)}..${r(oz + data.half)}; ground height ${r(lo + oy)}..${r(hi + oy)} m (world).`,
    `Water: ${doc.water.enabled ? `at ${r(doc.water.level + oy)} m` : 'none'}. Layers: ${doc.layers.map((l) => `${l.id} (${l.material})`).join(', ') || 'none'}.`,
    `Scatter types: ${doc.scatter.map((t) => `${t.id} (${t.kind === 'cover' ? 'cover' : `${counts.get(t.id) ?? 0} placed`}, ${t.source})`).join(', ') || 'none'}.`,
  ].join('\n')
}
