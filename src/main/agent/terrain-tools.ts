/**
 * Agent tools for terrains: make one from a starting point, change it by
 * description (sculpt regions and features, paint, scatter, water, by
 * region or by rules), and look at it as maps with coordinates. They run in
 * the live editor (undoable, visible at once). Exact op fields:
 * engine_reference("terrain").
 */
import { z } from 'zod'
import { terrainRpcSchemas, type TerrainRpcMethods } from '../../shared/terrain/rpc'
import { TerrainOpSchema } from '../../shared/terrain/ops'
import { PaintRuleSchema, ScatterRuleSchema } from '../../shared/terrain/rules'
import { BUILTIN_COVERS, BUILTIN_GROUND_MATERIALS, BUILTIN_OBJECTS } from '../../shared/terrain/format'
import { compactTool, referenceText } from './compact-tools'
import type { EngineInvoker } from './types'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

async function call(fn: () => Promise<Content[]>) {
  try {
    return { content: await fn() }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

const image = (map: { base64: string; mimeType: string } | null): Content[] => (map ? [{ type: 'image', data: map.base64, mimeType: map.mimeType }] : [])

export const TERRAIN_REFERENCE_INTRO = `Coordinates are WORLD meters: X east, Z south (north is -Z, up on maps), heights are world Y. A terrain is a square centered on its entity. Regions: {circle:{center:[x,z],radius}} | {rect:{min:[x,z],max:[x,z]}} | {polygon:[[x,z],...]} | {path:{points:[[x,z],...],width}}, each with optional feather (soft edge, m); omitted region = the whole terrain.
Rules (paintRules, scatterRules, scatter where): conditions height:[min,max] m (terrain-local), slope:[min,max] degrees, aboveWater:[min,max] m, onLayers:[ids], curvature:[min,max] m (+ gullies/hollows, - ridges), patches:0..1 or patchRange:[min,max] with patchSize m (forests ~[0.5,1] at 140 m, their edges [0.44,0.52]), jitter m (uneven lines), blend (soft edge). paintRules: the first rule is the base layer, later rules cover earlier ones. Without rules: the defaults (rock over ~35°, cliff over 50°, scree on shelves, grass up gullies, sand by water, snow caps on the top ~12% with an uneven edge; pine forests in bands with clearings, denser in valleys, thinning to the tree line, shrubs and stones at forest edges, reeds at shores, grass and flowers on meadows).
Features lake, valley, crater and riverbed get natural, ragged edges unless naturalEdges:false.
Layer materials: ground materials ${BUILTIN_GROUND_MATERIALS.join(', ')}; the engine's shared materials "builtin:<name>" (stone, ground, brick...); a .material.json file; or a seamless image path. Built-in scatter sources: objects ${BUILTIN_OBJECTS.join(', ')}; cover ${BUILTIN_COVERS.join(', ')}; or a .glb/.gltf model or an image path. Object density is per 100 m²; cover density 0..1.
In the .terrain.json file, "horizon": false hides the low land drawn from the terrain's edge out to the horizon (on by default for terrains of 256 m and more).
Work in passes, looking between them (terrain_view): shape (features, raise/flatten, noise, erode), then paint (paintRules, then paint touches), then scatter (scatterRules, clear paths/clearings with clear), then water. Erode after big shapes so they look natural. Flatten where buildings or paths go.
Game code: game.terrain.heightAt(x, z), normalAt, slopeAt, layerAt (paint id, e.g. footsteps), layersAt, raycast(origin, dir), objectsNear(x, z, r, type?), waterLevel, isUnderwater(p). Characters stand on it (heightfield collider); trees and rocks with collider: true block them.`

export function terrainReference(): string {
  return [
    referenceText('terrain_edit ops: {op, ...fields}', z.array(TerrainOpSchema), { discriminator: 'op', intro: TERRAIN_REFERENCE_INTRO }),
    referenceText('Paint rule fields', PaintRuleSchema),
    referenceText('Scatter rule fields', ScatterRuleSchema),
  ].join('\n\n')
}

export function terrainTools(invoke: EngineInvoker) {
  const s = terrainRpcSchemas
  return [
    compactTool(
      'terrain_create',
      'Make a terrain (ground to walk on, painted and planted) from a starting point: hills, island, valley (river bed), mountains or flat. Adds the entity and terrains/<name>.terrain.json; returns facts with world coordinates and a map. Then shape it with terrain_edit.',
      s['terrain.create'].shape,
      {},
      (p) => call(async () => {
        const r = (await invoke('terrain.create', p)) as TerrainRpcMethods['terrain.create']['result']
        return [{ type: 'text', text: r.summary }, ...image(r.map)]
      }),
    ),
    compactTool(
      'terrain_edit',
      'Change a terrain in one undoable step (a locked terrain refuses), ops in order: raise, flatten, smooth, noise, erode (regions: circle, rect, polygon, path); rim (the land rises along the edges, so the world ends at hills or a cliff, not an invisible wall); feature (mountain, hill, crater, plateau, valley, ridge, riverbed, lake at a point or along a path); paint a layer; paintRules (slope/height/water rules); scatter or scatterRules (trees, rocks, grass); clear; water; setLayer; setScatterType. World meters. Fields: engine_reference("terrain"). view returns a map after.',
      s['terrain.edit'].shape,
      { loose: { ops: 'Ops {op, ...}' }, topic: 'terrain' },
      (p) => call(async () => {
        const r = (await invoke('terrain.edit', p)) as TerrainRpcMethods['terrain.edit']['result']
        return [{ type: 'text', text: `${r.lines.join('\n')}\n${r.summary}` }, ...image(r.map)]
      }),
    ),
    compactTool(
      'terrain_view',
      'See a terrain from above: height (contours), paint or scatter map with a world-coordinate grid, scale and legend, optionally zoomed to a region; probe gives height, slope and layer at points. Use it to plan coordinates and check edits (capture_viewport shows it in 3D).',
      s['terrain.view'].shape,
      {},
      (p) => call(async () => {
        const r = (await invoke('terrain.view', p)) as TerrainRpcMethods['terrain.view']['result']
        const probes = r.probes.length ? `\nprobes: ${r.probes.map((q) => `[${q.x}, ${q.z}] h ${q.height} m, ${q.slope}°, ${q.layer}${q.underwater ? ', underwater' : ''}`).join('; ')}` : ''
        return [{ type: 'text', text: `${r.caption}\n${r.summary}${probes}` }, ...image(r.map)]
      }),
    ),
  ]
}

export function terrainToolLabels(p: Record<string, unknown>): Record<string, string> {
  const ops = Array.isArray(p.ops) ? p.ops.map((o) => (o && typeof o === 'object' ? String((o as { op?: unknown }).op ?? '') : '')).filter(Boolean) : []
  return {
    terrain_create: `Create terrain ${JSON.stringify(typeof p.name === 'string' ? p.name : typeof p.start === 'string' ? p.start : '')}`,
    terrain_edit: `Edit terrain: ${ops.slice(0, 4).join(', ')}${ops.length > 4 ? '…' : ''}`,
    terrain_view: `View terrain ${typeof p.kind === 'string' ? p.kind : 'paint'} map`,
  }
}
