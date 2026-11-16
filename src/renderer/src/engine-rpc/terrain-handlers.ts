/** Engine RPC handlers for terrains (see shared/terrain/rpc). Edits go through the terrain store: live and undoable. */
import { terrainRpcSchemas, terrainSummary, type TerrainProbe, type TerrainRpcMethods } from '@shared/terrain/rpc'
import { START_INFO } from '@shared/terrain/generate'
import type { EngineCapture } from '@shared/engine-rpc'
import { createTerrain, runTerrainOps, sceneTerrains, terrainOfEntity } from '@/terrain/actions'
import { getTerrain, openTerrain, type OpenTerrain } from '@/terrain/store'
import { canvasPngBase64, drawTerrainMap } from '@/terrain/map-image'
import type { MapKind } from '@shared/terrain/maps'
import { refuseLockedForAi } from './locks'

type Handlers = { [M in keyof TerrainRpcMethods]: (params: TerrainRpcMethods[M]['params']) => Promise<TerrainRpcMethods[M]['result']> }

export const terrainSchemas = terrainRpcSchemas

/** The terrain an agent call means: by entity id, or the scene's only terrain. */
async function resolve(id: string | undefined): Promise<{ id: string; name: string; terrain: OpenTerrain; origin: [number, number, number] }> {
  let target = id ? terrainOfEntity(id) : null
  if (id && !target) throw new Error(`Entity "${id}" has no terrain. Terrains in the scene: ${sceneTerrains().map((t) => t.entity.id).join(', ') || 'none (make one with terrain_create)'}.`)
  if (!target) {
    const all = sceneTerrains()
    if (!all.length) throw new Error('The scene has no terrain. Make one with terrain_create.')
    if (all.length > 1) throw new Error(`The scene has ${all.length} terrains; say which: ${all.map((t) => `${t.entity.id} (${t.entity.name})`).join(', ')}.`)
    target = all[0]!
  }
  const terrain = await openTerrain(target.file)
  if (!terrain) throw new Error(`Terrain "${target.file}" could not be opened.`)
  const p = target.entity.transform.position
  return { id: target.entity.id, name: target.entity.name, terrain, origin: [p[0], p[1], p[2]] }
}

function capture(terrain: OpenTerrain, kind: MapKind, origin: [number, number, number], options: { size?: number; region?: { minX: number; minZ: number; maxX: number; maxZ: number } } = {}): { map: EngineCapture; caption: string } {
  const picture = drawTerrainMap(terrain, kind, origin, { size: options.size ?? 640, region: options.region })
  return { caption: picture.caption, map: { mimeType: 'image/png', base64: canvasPngBase64(picture.canvas), width: picture.canvas.width, height: picture.canvas.height } }
}

export const terrainHandlers: Handlers = {
  async 'terrain.create'(p) {
    const made = await createTerrain({
      start: p.start,
      name: p.name ?? START_INFO[p.start].label,
      size: p.size,
      resolution: p.size && p.size > 2048 ? 2048 : undefined,
      seed: p.seed ?? 1 + Math.floor(Math.random() * 99999),
      relief: p.height,
      position: p.position,
      paint: p.paint,
      scatter: p.scatter,
      select: false,
    })
    const terrain = getTerrain(made.file)!
    const origin: [number, number, number] = p.position ?? [0, 0, 0]
    const { map } = capture(terrain, 'paint', origin)
    return { summary: terrainSummary(p.name ?? START_INFO[p.start].label, made.id, made.file, terrain.doc, terrain.data, origin), id: made.id, file: made.file, map }
  },

  async 'terrain.edit'(p) {
    const t = await resolve(p.terrain)
    // A terrain object the user locked (or that sits in a locked group or on a locked layer) keeps its ground.
    refuseLockedForAi(p, t.id, 'the ground was not changed')
    const lines = await runTerrainOps(t.terrain.path, p.ops, t.origin)
    const terrain = getTerrain(t.terrain.path)!
    return {
      summary: terrainSummary(t.name, t.id, terrain.path, terrain.doc, terrain.data, t.origin),
      lines,
      map: p.view ? capture(terrain, p.view, t.origin).map : null,
    }
  },

  async 'terrain.view'(p) {
    const t = await resolve(p.terrain)
    const [ox, oy, oz] = t.origin
    const region = p.region ? { minX: Math.min(p.region.min[0], p.region.max[0]), minZ: Math.min(p.region.min[1], p.region.max[1]), maxX: Math.max(p.region.min[0], p.region.max[0]), maxZ: Math.max(p.region.min[1], p.region.max[1]) } : undefined
    const { map, caption } = capture(t.terrain, p.kind ?? 'paint', t.origin, { size: p.size, region })
    const { data, doc } = t.terrain
    const probes: TerrainProbe[] = (p.probe ?? []).map(([x, z]) => {
      const h = data.heightAt(x - ox, z - oz) + oy
      const layer = doc.layers[data.dominantLayerAt(x - ox, z - oz, doc.layers.length)]?.id ?? ''
      return { x, z, height: Math.round(h * 100) / 100, slope: Math.round(data.slopeAt(x - ox, z - oz)), layer, underwater: doc.water.enabled && h < doc.water.level + oy }
    })
    return { summary: terrainSummary(t.name, t.id, t.terrain.path, doc, data, t.origin), caption, map, probes }
  },
}
