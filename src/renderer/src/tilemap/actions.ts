/**
 * Tilemap commands used by the interface and by the AI's tools alike: a new
 * map from a starting map, operations in bulk, dressing marked places with
 * the 2D kit's things. Each is one undo step.
 */
import { addEntity, createEntity, findEntity } from '@shared/scene-ops'
import { DEFAULT_TILE_LIGHT, tileLightReachOf } from '@shared/tilemap/lights'
import { DEFAULT_TILE_SWAY, TileSwaySchema, type TileSway } from '@shared/tilemap/sway'
import { SpriteComponentSchema, type Entity, type SceneDoc } from '@shared/scene'
import { backdropSize, backdropSprite, type BackdropKind } from '@shared/tilemap/backdrop'
import { TILEMAPS_DIR, type Place, type TilemapDoc, type TilemapLook } from '@shared/tilemap/format'
import { fitSceneToMap, startPoint } from './scene-fit'
import { generateMap, startInfo, type StartId } from '@shared/tilemap/generate'
import type { SideFinishReport } from '@shared/tilemap/generate-side'
import { applyOps, checkTilemapOps, type TilemapOp } from '@shared/tilemap/ops'
import { cellInfo } from '@shared/tilemap/query'
import { MapResolver } from '@shared/tilemap/autotile'
import { atlasSource } from '@runtime/tilemap/sheets'
import { dressMarks } from '@shared/kit2d/sets'
import { kit2dItem, kitObjectPath, parseKitObjectPath, type KitRef } from '@shared/kit2d/catalog'
import { placedKitLight, placedKitOccluder, placedKitSway } from '@shared/kit2d/placed'
import type { Mark } from '@shared/kit2d/marks'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { useEditorStore } from '@/store/editor'
import { toast } from '@/components/ui'
import { tileTools } from './painter'
import { getViewportHandle } from '@/viewport/handle'
import { addGroups, entitiesFor, materializeObject } from '@/world/actions'
import { ensureObjects } from '@/world/library'
import { addTilemap, beginTilemapEdit, getTilemap, markTilemapUnsaved, openTilemap, setTilemapDoc, tilemapDocChanged, type OpenTilemap } from './store'
import { pushWorldStep } from '@/terrain/store'
import { TilemapData } from '@shared/tilemap/data'
import { withGameRules } from '@shared/gameplay/game-rules'

export function tilemapOfEntity(id: string): { entity: Entity; file: string } | null {
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, id) : undefined
  const file = entity?.components.tilemap?.file
  return entity && file ? { entity, file } : null
}

export function sceneTilemaps(doc: SceneDoc | null = sceneStore.getState().doc): { entity: Entity; file: string }[] {
  return (doc?.entities ?? []).filter((e) => e.components.tilemap?.file).map((e) => ({ entity: e, file: e.components.tilemap!.file }))
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await fetch(projectFileUrl(path), { cache: 'no-store' })).ok
  } catch {
    return false
  }
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'map'
}

export async function freeTilemapPath(name: string): Promise<string> {
  const base = `${TILEMAPS_DIR}/${slug(name)}`
  for (let i = 1; i < 1000; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}.tilemap.json`
    if (!getTilemap(path) && !(await exists(path))) return path
  }
  throw new Error('No free tilemap file name.')
}

/** The look a new map takes: the scene camera's pixels per unit (32 and more: rich), else classic. */
export function sceneLook(): TilemapLook {
  const doc = sceneStore.getState().doc
  for (const e of doc?.entities ?? []) {
    const cam = e.components.camera
    if (cam?.projection === 'orthographic' && cam.pixelsPerUnit) return cam.pixelsPerUnit >= 32 ? 'rich' : 'classic'
  }
  return 'classic'
}

export interface CreateTilemapOptions {
  start: StartId
  name?: string
  size?: [number, number]
  look?: TilemapLook
  seed?: number
  view?: 'top' | 'side'
  /** Side-view starts: how rough the ground is, 0 gentle .. 1 rough (default 0.5). */
  rough?: number
  /** Side-view starts: walls at both ends (default true). */
  edges?: boolean
  /** World position of the map's top-left corner (default: centered on the origin). */
  position?: [number, number, number]
  /** Put the 2D kit's things on the marked places (default true). */
  dress?: boolean
  /** Select it and frame it (default true; the AI passes false). */
  select?: boolean
}

export { fitSceneToMap, startPoint } from './scene-fit'

/** Map position in the world: the top-left corner, so the map is centered on the origin. */
function centered(doc: TilemapDoc): [number, number, number] {
  return [-Math.floor(doc.size[0] / 2), Math.ceil(doc.size[1] / 2), 0]
}

/** Makes a new map (file, chunks and entity) from a starting map. */
export async function createTilemap(options: CreateTilemapOptions): Promise<{ id: string; file: string; doc: TilemapDoc; placed: number; dress: DressResult | null; start: [number, number]; moved: { player: string[]; camera: string | null; removed?: string[] }; settled?: SideFinishReport; rules: { on: string; goal: 'exit' | 'auto' } | null }> {
  if (!sceneStore.getState().doc) throw new Error('No scene is open in the editor.')
  const info = startInfo(options.start)
  const name = options.name ?? info?.name ?? 'Map'
  const file = await freeTilemapPath(name)
  const { doc, data, settled } = generateMap({ start: options.start, size: options.size, look: options.look ?? sceneLook(), seed: options.seed ?? 1 + Math.floor(Math.random() * 99999), view: options.view, rough: options.rough, edges: options.edges })
  // New maps have living water (reflections, waves); maps made before keep their plain water (shared/water).
  doc.water ??= {}
  await addTilemap(file, doc, data)
  const entity = createEntity('empty', { parent: null })
  const position = options.position ?? centered(doc)
  const placed: Entity = {
    ...entity,
    name,
    transform: { ...entity.transform, position },
    components: { tilemap: { file, collider: true } },
  }
  const moved: { player: string[]; camera: string | null; removed?: string[] } = { player: [], camera: null }
  // A made level is a game: Game rules come with it (side levels: reach the exit), unless the scene has them.
  const goal = doc.view === 'side' && doc.places.some((p) => p.kind === 'exit') ? 'exit' : 'auto'
  let rules: { on: string; goal: 'exit' | 'auto' } | null = null
  sceneStore.getState().commit(`Create ${name}`, (d) => {
    const fitted = fitSceneToMap(addEntity(d, placed), doc, position, moved)
    if (options.start === 'blank') return fitted
    const made = withGameRules(fitted, { goal })
    rules = made.on ? { on: made.on, goal } : null
    return made.doc
  })
  let dress: DressResult | null = null
  if (options.dress !== false) dress = await dressPlaces(placed.id, {})
  if (options.dress !== false && doc.view === 'side') await dressBackdrop(placed.id).catch((e) => console.warn('backdrop', e))
  const count = dress?.placed.length ?? 0
  if (options.select !== false) {
    sceneStore.getState().select(placed.id)
    // By hand: straight to painting (the brushes at the top left), so a first map needs no hunting.
    useEditorStore.getState().setViewMode('2d')
    tileTools.getState().setTool(placed.id, 'paint')
    toast(`${name} is ready`, { description: `${doc.size[0]} x ${doc.size[1]} tiles${dress?.placed.length ? `, ${dress.placed.length} things placed` : ''}. Paint with the brushes at the top left; press Play to walk it.${moved.removed?.length ? ` The starter ground strip was replaced by the map.` : ''}`, duration: 8000 })
    const start = doc.places.find((p) => p.kind === 'player-start')
    const cx = position[0] + (start ? start.x + 0.5 : doc.size[0] / 2)
    const cy = position[1] - (start ? start.y + 0.5 : doc.size[1] / 2)
    getViewportHandle()?.frameAround([cx, cy, 0], 24)
  }
  return { id: placed.id, file, doc, placed: count, dress, start: startPoint(doc, position), moved, settled, rules }
}

/**
 * Runs operations on a map as one undo step; returns what each did. All or
 * nothing: oversized operations are refused before anything changes, and
 * when one fails part-way the map is put back as it was. Only the chunks the
 * operations write are copied for undo.
 */
export async function runTilemapOps(file: string, ops: readonly TilemapOp[], label = 'Edit tilemap'): Promise<string[]> {
  const map = await openTilemap(file)
  if (!map) throw new Error(`Tilemap "${file}" could not be opened.`)
  try {
    checkTilemapOps(map.doc, map.data, ops)
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} (Nothing was changed.)`)
  }
  const edit = beginTilemapEdit(file, label)!
  // The operations change the description in place (new terrains, places): they work on a copy, kept only when all succeed.
  const doc = structuredClone(map.doc)
  const before = JSON.stringify(map.doc)
  let lines: string[] = []
  edit.watch()
  try {
    // One batch: views redraw once, after the map has its new description.
    map.data.batch(() => {
      try {
        lines = applyOps(doc, map.data, ops).lines
      } catch (error) {
        edit.rollback()
        throw error
      }
      if (JSON.stringify(doc) !== before) map.doc = doc
    })
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} (Nothing was changed.)`)
  } finally {
    edit.unwatch()
  }
  if (map.doc === doc) tilemapDocChanged(file)
  edit.commit()
  return lines
}

/** A map's places as the 2D kit's marks (world meters, y up). */
export function placesAsMarks(places: readonly Place[], origin: readonly [number, number, number]): Mark[] {
  const [ox, oy] = origin
  return places.map((p) => {
    const mark: Mark = { kind: p.kind as Mark['kind'], id: p.id, ...(p.facing ? { facing: p.facing } : {}), ...(p.side ? { side: p.side } : {}) }
    if (p.points?.length) mark.points = p.points.map(([x, y]) => [ox + x + 0.5, oy - y - 0.5])
    if (p.w || p.h) mark.rect = { x: ox + p.x, y: oy - p.y - (p.h ?? 1), w: p.w ?? 1, h: p.h ?? 1 }
    else mark.at = [ox + p.x + 0.5, oy - p.y - 1]
    const item = p.tags?.[0]
    if (item && (p.kind === 'prop' || p.kind === 'tree' || p.kind === 'building' || p.kind === 'chest' || p.kind === 'enemy' || p.kind === 'item')) mark.item = item
    return mark
  })
}

/** Is a world point blocked on a map (solid tiles)? */
function blockedTest(map: OpenTilemap, origin: readonly [number, number, number]): (x: number, y: number) => boolean {
  // Meanings only (no pictures needed): never waits for or builds the atlas.
  const resolver = new MapResolver(map.doc, atlasSource(map.doc, new Map(), true))
  return (x, y) => {
    const cx = Math.floor(x - origin[0])
    // Feet stand on the top edge of the cell below: test the cell they stand in.
    const cy = Math.floor(origin[1] - y - 1e-3)
    const info = cellInfo(map.doc, map.data, resolver, cx, cy)
    return info.blocks || info.water || info.hazard
  }
}

/**
 * Puts the 2D kit's things (houses, props, trees, enemies...) on a map's
 * marked places, by the kit's rules (`dressMarks`), as one undo step.
 * `kinds` / `tag` narrow which places; `object` places one given object at
 * each matching place instead.
 */
export interface DressResult {
  placed: { id: string; name: string }[]
  /** Placements the kit asked for. */
  asked: number
  /** Sources that could not be made into objects, with why. */
  missing: string[]
}

export async function dressPlaces(entityId: string, options: { kinds?: string[]; tag?: string; object?: string; seed?: number }): Promise<DressResult> {
  const target = tilemapOfEntity(entityId)
  if (!target) throw new Error(`Entity "${entityId}" has no tilemap.`)
  const map = await openTilemap(target.file)
  if (!map) throw new Error(`Tilemap "${target.file}" could not be opened.`)
  const origin = target.entity.transform.position
  const places = map.doc.places.filter((p) => (!options.kinds || options.kinds.includes(p.kind)) && (!options.tag || (p.tags ?? []).includes(options.tag)))
  const marks = placesAsMarks(places, origin)
  let placements: { source: string; x: number; y: number; flipX?: boolean }[]
  if (options.object) placements = marks.map((m) => ({ source: options.object!, x: m.rect ? m.rect.x + m.rect.w / 2 : m.at![0], y: m.rect ? m.rect.y : m.at![1] }))
  else {
    try {
      placements = dressMarks(marks, { look: map.doc.look, view: map.doc.view, seed: options.seed ?? map.doc.seed, blocked: blockedTest(map, origin) })
    } catch (error) {
      console.warn('dressMarks failed', error)
      placements = []
    }
  }
  if (!placements.length) return { placed: [], asked: 0, missing: [] }
  const files = new Map<string, string | null>()
  const refs = new Map<string, KitRef>()
  const missing: string[] = []
  const kit = { look: map.doc.look, view: map.doc.view }
  for (const p of placements) {
    if (files.has(p.source)) continue
    // Short kit sources ("2D kit/cottage") take the map's look and view.
    const ref = parseKitObjectPath(p.source, kit)
    if (ref) refs.set(p.source, ref)
    const full = ref ? kitObjectPath(ref) : p.source
    let file: string | null = null
    let why = ''
    try {
      file = await materializeObject(full)
    } catch (error) {
      why = error instanceof Error ? error.message : String(error)
    }
    if (!file) missing.push(`${p.source} (${why || `no reusable object at ${full}`})`)
    files.set(p.source, file)
  }
  await ensureObjects([...files.values()].filter((f): f is string => !!f))
  const groups = []
  for (const p of placements) {
    const file = files.get(p.source)
    if (!file) continue
    const made = entitiesFor(file, { position: [p.x, p.y, 0], ...(p.flipX ? { scale: [-1, 1, 1] } : {}) })
    if (made) groups.push(aliveKitCopy(made, refs.get(p.source)))
  }
  const ids = addGroups(`Dress ${target.entity.name}`, groups, false)
  return { placed: ids.map((id) => ({ id, name: findEntity(sceneStore.getState().doc!, id)?.name ?? id })), asked: placements.length, missing }
}

/**
 * A kit thing a generator places, made alive (shared/kit2d/placed.ts): plants sway with the wind,
 * hanging things swing, solid props block 2D light at their base, torches light the room. A change of the new copy only
 * (saved as the copy's own setting), so the reusable object and copies already placed stay as they are.
 */
function aliveKitCopy(made: Entity[], ref: KitRef | undefined): Entity[] {
  const def = ref ? kit2dItem(ref.id) : null
  const root = made[0]
  const sprite = root?.components.sprite
  if (!def || !ref || !root || !sprite) return made
  const sway = placedKitSway(def)
  const occluder = placedKitOccluder(def, ref.view)
  const light = placedKitLight(def, ref.view)
  if (!sway && !occluder && !light) return made
  const next = { ...sprite, ...(sway && !sprite.sway ? { sway } : {}), ...(occluder && !sprite.occluder ? { occluder } : {}) }
  return [{ ...root, components: { ...root.components, sprite: next } }, ...made.slice(1).map((e) => (light && e.components.light ? { ...e, components: { ...e.components, light: { ...e.components.light, range: e.components.light.range * light.range, intensity: Math.round(e.components.light.intensity * light.intensity * 1000) / 1000 } } } : e))]
}

/** World point of the scene's tilemap's player start (feet), or null. */
export function tilemapPlayerStart(): [number, number] | null {
  for (const { entity, file } of sceneTilemaps()) {
    const map = getTilemap(file)
    const p = map?.doc.places.find((q) => q.kind === 'player-start')
    if (!map || !p) continue
    const [ox, oy] = entity.transform.position
    return [ox + p.x + 0.5, oy - p.y - (map.doc.view === 'side' ? 1 : 0.5)]
  }
  return null
}

/**
 * A camera that follows the player and has no level edges yet keeps inside
 * the scene's (first) tile map: added after the map, the player's camera
 * would otherwise show the void past its edge. Pure (for the same commit).
 */
export function withMapCameraBounds(d: SceneDoc): SceneDoc {
  const first = sceneTilemaps(d)[0]
  const map = first ? getTilemap(first.file) : null
  if (!first || !map) return d
  const [ox, oy] = first.entity.transform.position
  const bounds = { useBounds: true, minX: ox, maxX: ox + map.doc.size[0], minY: oy - map.doc.size[1], maxY: oy }
  return {
    ...d,
    entities: d.entities.map((e) => {
      const b = e.components.behaviors as Record<string, Record<string, unknown>> | undefined
      if (!b?.FollowCamera2D || b.FollowCamera2D.useBounds) return e
      return { ...e, components: { ...e.components, behaviors: { ...b, FollowCamera2D: { ...b.FollowCamera2D, ...bounds } } } }
    }),
  }
}

/** Cells to add (positive) or take away (negative) on each side of a map. */
export interface MapEdges {
  left?: number
  right?: number
  top?: number
  bottom?: number
}

/**
 * Grows a map to `w` x `h` cells (to the right and down: nothing moves),
 * filling the new space with the ground it has most of. One undo step.
 */
export async function resizeTilemap(file: string, w: number, h: number): Promise<void> {
  const map = await openTilemap(file)
  if (!map) throw new Error(`Tilemap "${file}" could not be opened.`)
  await resizeTilemapEdges(file, { right: Math.max(0, Math.round(w) - map.doc.size[0]), bottom: Math.max(0, Math.round(h) - map.doc.size[1]) })
}

/**
 * Grows or shrinks a map on any side. What is painted stays where it is in
 * the world: growing left or up moves the map object by as much. New space
 * gets the ground the map has most of; marked places outside the new edges
 * go. Undo puts the cells, the places and the object back.
 */
export async function resizeTilemapEdges(file: string, edges: MapEdges): Promise<{ size: [number, number] } | null> {
  const map = await openTilemap(file)
  if (!map) throw new Error(`Tilemap "${file}" could not be opened.`)
  const [ow, oh] = map.doc.size
  const left = Math.round(edges.left ?? 0)
  const top = Math.round(edges.top ?? 0)
  const nw = Math.max(4, Math.min(4096, ow + left + Math.round(edges.right ?? 0)))
  const nh = Math.max(4, Math.min(4096, oh + top + Math.round(edges.bottom ?? 0)))
  if (nw === ow && nh === oh && !left && !top) return null
  const before = { doc: map.doc, data: map.data }
  const places = map.doc.places
    .map((q) => ({ ...q, x: q.x + left, y: q.y + top, ...(q.points ? { points: q.points.map(([x, y]) => [x + left, y + top] as [number, number]) } : {}) }))
    .filter((q) => q.x >= 0 && q.y >= 0 && q.x < nw && q.y < nh)
    .map((q) => (q.points ? { ...q, points: q.points.filter(([x, y]) => x >= 0 && y >= 0 && x < nw && y < nh) } : q))
  const doc: TilemapDoc = { ...map.doc, size: [nw, nh], places }
  const data = new TilemapData(nw, nh, doc.layers.length)
  const ground = [...map.data.counts(0).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  data.batch(() => {
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const sx = x - left
      const sy = y - top
      const inside = sx >= 0 && sy >= 0 && sx < ow && sy < oh
      for (let l = 0; l < doc.layers.length; l++) {
        const v = inside ? map.data.get(l, sx, sy) : l === 0 ? ground : 0
        if (v) data.set(l, x, y, v)
      }
    }
  })
  for (const key of data.usedChunks()) data.dirty.add(key)
  const swap = (to: { doc: TilemapDoc; data: TilemapData }) => {
    const m = getTilemap(file)
    if (!m) return
    m.data = to.data
    for (const key of to.data.usedChunks()) to.data.dirty.add(key)
    setTilemapDoc(m, to.doc)
    markTilemapUnsaved(file, true)
  }
  const after = { doc, data }
  const what = nw * nh >= ow * oh ? 'Grow' : 'Shrink'
  const label = `${what} the map to ${nw} x ${nh}`
  // The map object moves when the left or top edge does, so the painted world stays put.
  const entity = sceneTilemaps().find((t) => t.file === file)?.entity
  // The scene step that moved it (by identity: a full history keeps its length).
  let moved: number | null = null
  if (entity && (left || top)) {
    const [x, y, z] = entity.transform.position
    sceneStore.getState().commit(label, (d) => ({ ...d, entities: d.entities.map((e) => (e.id === entity.id ? { ...e, transform: { ...e.transform, position: [x - left, y + top, z] } } : e)) }))
    moved = sceneStore.getState().past.at(-1)?.id ?? null
  }
  swap(after)
  pushWorldStep(file, label, {
    // One undo for both: the cells, then the object's move (when it is still the last scene step).
    undo: () => {
      swap(before)
      const scene = sceneStore.getState()
      if (moved !== null && scene.past.at(-1)?.id === moved) scene.undo()
    },
    redo: () => {
      const scene = sceneStore.getState()
      if (moved !== null && scene.future.at(-1)?.id === moved) scene.redo()
      swap(after)
    },
  })
  return { size: [nw, nh] }
}

/** Shows or hides a layer of a map (saved with it, the same in Play). One undo step. */
export function setTilemapLayerVisible(file: string, index: number, visible: boolean): void {
  const map = getTilemap(file)
  const layer = map?.doc.layers[index]
  if (!map || !layer || layer.visible === visible) return
  const set = (v: boolean) => {
    const m = getTilemap(file)
    if (!m) return
    m.doc = { ...m.doc, layers: m.doc.layers.map((x, k) => (k === index ? { ...x, visible: v } : x)) }
    tilemapDocChanged(file)
  }
  set(visible)
  pushWorldStep(file, `${visible ? 'Show' : 'Hide'} the ${layer.name.toLowerCase()} layer`, { undo: () => set(!visible), redo: () => set(visible) })
}

/** Side view: how much water and lava show over what is in them (0..1; saved with the map). One undo step. */
export function setTilemapLiquidFront(file: string, value: number): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc.liquidFront
  const next = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100
  if (before === next) return
  const set = (v: number | undefined) => {
    const m = getTilemap(file)
    if (!m) return
    const { liquidFront: _old, ...rest } = m.doc
    m.doc = v === undefined ? rest : { ...rest, liquidFront: v }
    tilemapDocChanged(file)
  }
  set(next)
  pushWorldStep(file, 'Water tint', { undo: () => set(before), redo: () => set(next) })
}

/** How strongly torch and lava tiles light their surroundings in 2D light (0..3; saved with the map). One undo step. */
export function setTilemapTileLight(file: string, value: number): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc.tileLight
  const next = Math.round(Math.min(3, Math.max(0, value)) * 100) / 100
  if ((before ?? DEFAULT_TILE_LIGHT) === next) return
  const set = (v: number | undefined) => {
    const m = getTilemap(file)
    if (!m) return
    const { tileLight: _old, ...rest } = m.doc
    m.doc = v === undefined ? rest : { ...rest, tileLight: v }
    tilemapDocChanged(file)
  }
  set(next)
  pushWorldStep(file, 'Tile light', { undo: () => set(before), redo: () => set(next) })
}

/** How far torch and lava tiles light, times the usual (0.5..3; saved with the map). One undo step. */
export function setTilemapTileLightReach(file: string, value: number): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc.tileLightReach
  const next = Math.round(Math.min(3, Math.max(0.5, value)) * 100) / 100
  if (tileLightReachOf(map.doc) === next) return
  const set = (v: number | undefined) => {
    const m = getTilemap(file)
    if (!m) return
    const { tileLightReach: _old, ...rest } = m.doc
    m.doc = v === undefined ? rest : { ...rest, tileLightReach: v }
    tilemapDocChanged(file)
  }
  set(next)
  pushWorldStep(file, 'Tile light reach', { undo: () => set(before), redo: () => set(next) })
}

/**
 * Whether the map's plants move with the wind and bend where things walk through them (null: they
 * stand still as drawn), or a change of how much (saved with the map). One undo step.
 */
export function setTilemapSway(file: string, change: Partial<TileSway> | null): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc.sway
  const next = change === null ? undefined : TileSwaySchema.parse({ ...DEFAULT_TILE_SWAY, ...before, ...change })
  if (JSON.stringify(before ?? null) === JSON.stringify(next ?? null)) return
  const set = (v: TileSway | undefined) => {
    const m = getTilemap(file)
    if (!m) return
    const { sway: _old, ...rest } = m.doc
    m.doc = v === undefined ? rest : { ...rest, sway: v }
    tilemapDocChanged(file)
  }
  set(next)
  pushWorldStep(file, change === null ? 'Plants stand still' : before ? 'Plant sway' : 'Plants sway in the wind', { undo: () => set(before), redo: () => set(next) })
}

/**
 * Side view: a sky and far-to-near parallax layers behind the map
 * (mountains, hills, trees from the 2D kit), when the scene has no layers of
 * its own yet. One undo step.
 */
export async function dressBackdrop(entityId: string): Promise<number> {
  const target = tilemapOfEntity(entityId)
  const scene = sceneStore.getState().doc
  const map = target ? await openTilemap(target.file) : null
  if (!target || !map || !scene || map.doc.view !== 'side') return 0
  const existing = scene.layers ?? []
  if (existing.some((l) => l.id === 'sky' || l.id === 'far')) return 0
  const [ox, oy] = target.entity.transform.position
  const [sx, sy] = startPoint(map.doc, [ox, oy, 0])
  const start = (map.doc.start ?? '').split(' ')[0] ?? ''
  const look = map.doc.look
  const mood = (scene.environment as { mood?: string }).mood ?? ''
  const night = mood === '2d-night'
  const dusk = mood === '2d-dusk'
  const cave = start === 'cave-run' || mood === '2d-cave'
  const sky = cave ? ['#0b0a12', '#17151f', '#221f2b'] : night ? ['#0b1230', '#1d2b5a', '#36497a'] : dusk ? ['#38407a', '#b8687a', '#f2b37a'] : ['#4a97df', '#86c5ee', '#dcf0f5']
  const tint = cave ? '#ffffff' : night ? '#5a6890' : dusk ? '#ffd2b4' : '#ffffff'
  const fill = { kind: 'gradient', color: '#ffffff', colors: sky, angle: 0, amount: 0.5, scale: 6, height: 0, thickness: 6, speed: 1, softness: 0.5, pixelate: true, seed: 1 }
  const layer = (id: string, name: string, parallax: [number, number], extra: Record<string, unknown> = {}) => ({ id, name, visible: true, locked: true, lockedBy: 'engine', opacity: 1, tint: '#ffffff', mix: 'normal', parallax, drift: [0, 0], offset: [0, 0], repeat: 'none', light: false, ...extra })
  // Strips per start, back to front: [layer, kind, parallax, bottom (m from the start's feet)].
  const plan: [string, BackdropKind, number, number][] = cave
    ? [['far', 'cave', 0.2, -5], ['middle', 'cave', 0.45, -7]]
    : start === 'castle'
      ? [['clouds', 'clouds', 0.06, 3], ['far', 'mountains', 0.12, -3], ['middle', 'castle', 0.3, -4], ['near', 'trees', 0.55, -3]]
      : start === 'floating-islands'
        ? [['clouds', 'clouds', 0.05, 4], ['far', 'mountains', 0.1, -8], ['middle', 'clouds', 0.25, -6], ['near', 'hills', 0.4, -10]]
        : [['clouds', 'clouds', 0.06, 3], ['far', 'mountains', 0.12, -3], ['middle', 'hills', 0.3, -2.5], ['near', 'trees', 0.55, -2.5]]
  const layers: Record<string, unknown>[] = [layer('sky', 'Sky', [0, 0], { fill })]
  const entities: Entity[] = []
  const sprite = (id: string, kind: BackdropKind, x: number, y: number) => {
    const base = createEntity('sprite', { parent: null })
    entities.push({ ...base, name: `Backdrop: ${id}`, layer: id, transform: { ...base.transform, position: [x, y, 0] }, components: { sprite: SpriteComponentSchema.parse({ image: backdropSprite(kind, look) }) } } as Entity)
  }
  if (!cave) sprite('sky', night ? 'moon' : 'sun', sx + 5, sy + (dusk ? 2.2 : 4.2))
  const names: Record<string, string> = { clouds: 'Clouds', far: 'Far away', middle: 'Middle distance', near: 'Near background' }
  for (const [id, kind, p, bottom] of plan) {
    const [w] = backdropSize(kind)
    // Strips standing on the ground move less vertically than across: their bases stay below the view
    // as the camera follows the player up and down (they also carry plain ground under them, see backdrop.ts).
    const py = kind === 'clouds' ? p : Math.round(p * 50) / 100
    layers.push(layer(id, names[id] ?? id, [p, py], { repeat: 'x', tint: id === 'clouds' ? '#ffffff' : tint, ...(kind === 'clouds' ? { drift: [id === 'clouds' ? 0.15 : 0.3, 0] } : {}) }))
    sprite(id, kind, sx - w / 2, sy + bottom)
  }
  layers.push(layer('world', 'World', [1, 1], { locked: false }))
  // Behind whatever layers the scene has already; a world layer only when there is none.
  const hasWorld = existing.some((e) => e.id === 'world')
  const next = [...layers.filter((l) => l.id !== 'world'), ...(hasWorld ? [] : layers.filter((l) => l.id === 'world')), ...existing]
  sceneStore.getState().commit('Sky and backdrop', (d) => ({ ...d, layers: next as never, entities: [...d.entities, ...entities] }))
  return entities.length
}
