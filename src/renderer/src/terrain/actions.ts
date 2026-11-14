/**
 * Terrain commands used by the interface and by the agent's tools alike:
 * new terrain from a starting point, operations by description, automatic
 * painting and planting, heightmap import and export. Each is one undo step.
 */
import { create } from 'zustand'
import { addEntity, createEntity, findEntity } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import type { GenerateOptions } from '@shared/terrain/generate'
import { TERRAINS_DIR, type TerrainDoc } from '@shared/terrain/format'
import { applyTerrainOps, type TerrainOp } from '@shared/terrain/ops'
import { coverByRules, defaultPaintRules, defaultScatterRules, paintByRules, ruleContext } from '@shared/terrain/rules'
import { clearObjects, placeObjects } from '@shared/terrain/scatter'
import { decodePng, encodePng } from '@shared/pixel/png'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import type { TerrainData } from '@shared/terrain/data'
import { addTerrain, beginEdit, commitEdit, getTerrain, openTerrain, type OpenTerrain } from './store'
import { terrainTools } from './tools'
import { CancelledError, generateTerrainAsync } from './worker-client'

export interface TerrainJob {
  label: string
  /** 0..1 */
  fraction: number
  stage: string
  cancel(): void
}

/** The terrain being generated right now (the interface shows its progress and a Cancel). */
export const useTerrainJob = create<{ job: TerrainJob | null }>(() => ({ job: null }))

/** Generates in a worker, showing progress; rejects with CancelledError when cancelled. */
async function generate(label: string, options: GenerateOptions) {
  if (useTerrainJob.getState().job) throw new Error('A terrain is being made already; wait for it or cancel it.')
  const controller = new AbortController()
  const job: TerrainJob = { label, fraction: 0, stage: 'Starting', cancel: () => controller.abort() }
  useTerrainJob.setState({ job })
  try {
    return await generateTerrainAsync(options, (fraction, stage) => useTerrainJob.setState({ job: { ...job, fraction, stage } }), controller.signal)
  } finally {
    useTerrainJob.setState({ job: null })
  }
}

export { CancelledError }

/** Terrain file and entity of a scene entity with a terrain component. */
export function terrainOfEntity(id: string): { entity: Entity; file: string } | null {
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, id) : undefined
  const file = entity?.components.terrain?.file
  return entity && file ? { entity, file } : null
}

/** Every terrain entity of the open scene. */
export function sceneTerrains(): { entity: Entity; file: string }[] {
  const doc = sceneStore.getState().doc
  return (doc?.entities ?? []).filter((e) => e.components.terrain?.file).map((e) => ({ entity: e, file: e.components.terrain!.file }))
}

/**
 * A dry, fairly level point on a terrain's surface (world space): the nearest
 * one to its middle, searching outward in rings. Where a character is put and
 * where the editor looks when the terrain is new.
 */
export function standPoint(data: TerrainData, doc: TerrainDoc, origin: readonly [number, number, number]): [number, number, number] {
  const [ox, oy, oz] = origin
  const dry = doc.water.enabled ? doc.water.level + 0.3 : -Infinity
  const at = (x: number, z: number): [number, number, number] => [x + ox, data.heightAt(x, z) + oy, z + oz]
  for (let radius = 0; radius <= data.half - 4; radius += 6) {
    const steps = radius === 0 ? 1 : 16
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      const x = Math.cos(angle) * radius
      const z = Math.sin(angle) * radius
      if (data.heightAt(x, z) > dry && data.slopeAt(x, z) < 20) return at(x, z)
    }
  }
  return at(0, 0)
}

/** A point to stand on in the scene's terrain, or undefined when there is no loaded terrain with collision. */
export function terrainStandPoint(): [number, number, number] | undefined {
  for (const { entity, file } of sceneTerrains()) {
    if (entity.components.terrain?.collider === false) continue
    const open = getTerrain(file)
    if (open) return standPoint(open.data, open.doc, entity.transform.position)
  }
  return undefined
}

async function exists(path: string): Promise<boolean> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store', method: 'GET' })
    return response.ok
  } catch {
    return false
  }
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'terrain'
}

/** A free terrain file path for a name ("terrains/island.terrain.json", "terrains/island-2...."). */
export async function freeTerrainPath(name: string): Promise<string> {
  const base = `${TERRAINS_DIR}/${slug(name)}`
  for (let i = 1; i < 1000; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}.terrain.json`
    if (!getTerrain(path) && !(await exists(path))) return path
  }
  throw new Error('No free terrain file name.')
}

export interface CreateTerrainOptions extends GenerateOptions {
  name?: string
  /** World position of the terrain's center. */
  position?: [number, number, number]
  /** Select it and turn the sculpt brushes on (default true; the agent passes false). */
  select?: boolean
}

/** Makes a new terrain (file and entity) from a starting point. */
export async function createTerrain(options: CreateTerrainOptions): Promise<{ id: string; file: string; doc: TerrainDoc; objects: number }> {
  if (!sceneStore.getState().doc) throw new Error('No scene is open in the editor.')
  const name = options.name ?? 'Terrain'
  const file = await freeTerrainPath(name)
  const { doc, data } = await generate(`Making ${name}`, options)
  await addTerrain(file, doc, data)
  const entity = createEntity('empty', { parent: null })
  const placed: Entity = {
    ...entity,
    name,
    transform: { ...entity.transform, position: options.position ?? [0, 0, 0] },
    components: { terrain: { file, collider: true, castShadow: true, receiveShadow: true } },
  }
  sceneStore.getState().commit(`Create ${name}`, (d) => addEntity(d, placed))
  if (options.select !== false) {
    sceneStore.getState().select(placed.id)
    terrainTools.getState().setMode(placed.id, 'sculpt')
    // Look at the new land from above its surface: the view may otherwise sit under a hill.
    const [x, y, z] = standPoint(data, doc, placed.transform.position)
    getViewportHandle()?.frameAround([x, y, z], Math.min(120, Math.max(30, doc.size * 0.15)))
  }
  return { id: placed.id, file, doc, objects: data.objectCount() }
}

/** Starts a terrain over from a starting point (same file, one undo step). */
export async function regenerateTerrain(file: string, options: GenerateOptions): Promise<void> {
  const terrain = await openTerrain(file)
  if (!terrain) throw new Error(`Terrain "${file}" could not be opened.`)
  const fresh = await generate('Starting the terrain over', { ...options, size: terrain.doc.size, resolution: terrain.doc.resolution })
  const edit = beginEdit(file, 'Start the terrain over')!
  for (const kind of ['h', 'p', 'c', 'o'] as const) edit.captureAll(kind)
  terrain.data.heights.set(fresh.data.heights)
  terrain.data.paint.set(fresh.data.paint)
  terrain.data.cover.set(fresh.data.cover)
  for (const key of [...terrain.data.objects.keys()]) {
    terrain.data.objects.set(key, [])
    terrain.data.objectsChanged(key)
  }
  for (const [key, list] of fresh.data.objects) {
    terrain.data.objects.set(key, list)
    terrain.data.objectsChanged(key)
  }
  for (const kind of ['h', 'p', 'c'] as const) terrain.data.touchAll(kind)
  commitEdit(file, edit, { ...terrain.doc, water: fresh.doc.water, heightRange: fresh.doc.heightRange, start: fresh.doc.start, layers: terrain.doc.layers.length ? terrain.doc.layers : fresh.doc.layers, scatter: terrain.doc.scatter.length ? terrain.doc.scatter : fresh.doc.scatter })
}

/** Applies operations by description; returns one line per operation. */
export async function runTerrainOps(file: string, ops: readonly TerrainOp[], origin: [number, number, number], seed = 1): Promise<string[]> {
  const terrain = await openTerrain(file)
  if (!terrain) throw new Error(`Terrain "${file}" could not be opened.`)
  const edit = beginEdit(file, ops.length === 1 ? `Terrain: ${ops[0]!.op}` : `Terrain: ${ops.length} changes`)!
  let result: { doc: TerrainDoc; lines: string[] }
  try {
    result = applyTerrainOps({ data: terrain.data, doc: terrain.doc, edit, origin, seed }, ops)
  } catch (error) {
    // Nothing half-done stays: put back what the operations before the failing one changed.
    const patch = edit.finish()
    if (patch) (await import('@shared/terrain/history')).undoPatch(terrain.data, patch)
    throw error
  }
  commitEdit(file, edit, result.doc)
  return result.lines
}

/** Paints the whole terrain by the default rules (slope rock, height snow, beaches). */
export function autoPaint(file: string): void {
  const terrain = getTerrain(file)
  if (!terrain) return
  const edit = beginEdit(file, 'Paint automatically')
  paintByRules(terrain.data, terrain.doc, defaultPaintRules(terrain.doc, terrain.data), edit, { seed: 1 })
  commitEdit(file, edit)
}

/** Plants the whole terrain by the default rules (replacing what those types had). */
export function autoScatter(file: string): void {
  const terrain = getTerrain(file)
  if (!terrain) return
  const edit = beginEdit(file, 'Plant automatically')
  const rules = defaultScatterRules(terrain.doc, terrain.data)
  const ctx = ruleContext(terrain.data, terrain.doc, 1)
  coverByRules(terrain.data, terrain.doc, rules, edit, { context: ctx })
  const types = new Map(terrain.doc.scatter.map((t) => [t.id, t]))
  const objectRules = rules.filter((r) => types.get(r.type)?.kind === 'object')
  clearObjects(terrain.data, edit, () => true, new Set(objectRules.map((r) => r.type)))
  const half = terrain.data.half
  placeObjects(terrain.data, terrain.doc, objectRules.map((r) => ({ type: types.get(r.type)!, density: r.density, where: r })), edit, { minX: -half, minZ: -half, maxX: half, maxZ: half, weight: () => 1, seed: 1, context: ctx })
  commitEdit(file, edit)
}

// --- heightmaps -------------------------------------------------------------------------

/** The heights as a 16-bit grayscale-like PNG (8-bit RGBA: R high byte, G low byte; B and A show the gray). */
export function exportHeightmap(terrain: OpenTerrain): Uint8Array {
  const { data } = terrain
  const [lo, hi] = data.heightBounds()
  const span = Math.max(1e-6, hi - lo)
  const rgba = new Uint8Array(data.n * data.n * 4)
  for (let i = 0; i < data.count; i++) {
    const v = Math.round(((data.heights[i]! - lo) / span) * 65535)
    const gray = v >> 8
    rgba[i * 4] = gray
    rgba[i * 4 + 1] = gray
    rgba[i * 4 + 2] = gray
    rgba[i * 4 + 3] = 255
  }
  return encodePng({ width: data.n, height: data.n, data: rgba })
}

/** Sets heights from an image (brightness: black = `low`, white = `high`), resampled to the terrain. */
export function importHeightmap(file: string, png: Uint8Array, low: number, high: number): void {
  const terrain = getTerrain(file)
  if (!terrain) return
  const image = decodePng(png)
  const { data } = terrain
  const edit = beginEdit(file, 'Import heightmap')!
  edit.captureAll('h')
  const lum = (x: number, y: number) => {
    const i = (Math.min(image.height - 1, Math.max(0, y)) * image.width + Math.min(image.width - 1, Math.max(0, x))) * 4
    return (image.data[i]! * 0.299 + image.data[i + 1]! * 0.587 + image.data[i + 2]! * 0.114) / 255
  }
  for (let iz = 0; iz < data.n; iz++) {
    const gy = (iz / (data.n - 1)) * (image.height - 1)
    const y0 = Math.floor(gy)
    const fy = gy - y0
    for (let ix = 0; ix < data.n; ix++) {
      const gx = (ix / (data.n - 1)) * (image.width - 1)
      const x0 = Math.floor(gx)
      const fx = gx - x0
      const a = lum(x0, y0) + (lum(x0 + 1, y0) - lum(x0, y0)) * fx
      const b = lum(x0, y0 + 1) + (lum(x0 + 1, y0 + 1) - lum(x0, y0 + 1)) * fx
      data.heights[iz * data.n + ix] = low + (a + (b - a) * fy) * (high - low)
    }
  }
  data.touchAll('h')
  commitEdit(file, edit)
}
