/**
 * Tilemaps in the running game: loading map files (description and chunks)
 * from the project, reloading only what changed while the game runs in the
 * editor, colliders made from the tiles, and the `Tilemap` object game code
 * uses (`game.tilemap`).
 *
 * Collision: solid tiles become merged boxes (per chunk, rebuilt only where
 * cells changed) on one static body of the map's object; ramps are wedges.
 * One-way tiles, ladders, water and hazards become small child objects with
 * the engine behaviors and tags the 2D characters already know
 * (OneWayPlatform, Ladder, tags "water" and "hazard"), so PlatformerCharacter
 * and TopDownCharacter work on tiles with no change.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector2, Vector3, type Camera, type Object3D } from 'three'
import { CHUNK, isTilemapPath, mapEnds, parseChunkPath, parseTilemapDoc, tilemapDataDir, type Place, type TilemapComponent, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey, chunkOf, EMPTY, TilemapData, type ChunkKey } from '@shared/tilemap/data'
import { decodeChunk, loadTilemapData } from '@shared/tilemap/chunks'
import { decodePack, PACK_NAME } from '@shared/tilemap/pack'
import { cellInfo, chunkShapes, findPath, WalkGrid } from '@shared/tilemap/query'
import { layerIndex, terrainValue } from '@shared/tilemap/ops'
import { WetTiles } from '@shared/water/wet'
import type { Entity, EntitySpec } from '../api'
import type { TilemapChunkCells } from '@shared/play'
import type { BodyImpl, PhysicsEntity, PhysicsWorld } from '../physics/world'
import type { FindSpotOptions, MapPlace, PathOptions, Tilemap, TileInfo } from './api'
import { TilemapView } from './view'
import { requestBuiltinAtlas, type AtlasMaker } from './atlas-cache'

export interface LoadedTilemap {
  path: string
  doc: TilemapDoc
  data: TilemapData
}

export interface TilemapAssetsOptions {
  url(path: string): string
  read?(path: string): Promise<string | null>
  hasPack?(path: string): boolean
  onChange?(): void
  warn?(message: string): void
}

type Listener = (map: LoadedTilemap) => void

/** Map files of a game, by path, loaded once and kept in step with the files. */
export class TilemapAssets {
  private readonly loaded = new Map<string, Promise<LoadedTilemap | null>>()
  private readonly ready = new Map<string, LoadedTilemap>()
  private readonly listeners = new Map<string, Set<Listener>>()

  constructor(private readonly options: TilemapAssetsOptions) {}

  private async text(path: string): Promise<string | null> {
    if (this.options.read) return this.options.read(path)
    try {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      if (response.ok) return await response.text()
      await response.body?.cancel()
      return null
    } catch {
      return null
    }
  }

  private async fetchMap(path: string): Promise<LoadedTilemap | null> {
    const raw = await this.text(path)
    if (raw === null) {
      this.options.warn?.(`Tilemap "${path}" was not found.`)
      return null
    }
    const parsed = parseTilemapDoc(raw)
    if (!parsed.ok) {
      this.options.warn?.(`Tilemap "${path}" is not valid: ${parsed.error}`)
      return null
    }
    const doc = parsed.doc
    // One request for the whole map when the editor wrote a pack; else every chunk file is tried.
    const packPath = `${tilemapDataDir(path)}/${PACK_NAME}`
    const pack = this.options.hasPack?.(packPath) === false ? null : await this.text(packPath)
    let names: string[] | null = null
    const texts = new Map<string, string>()
    if (pack) {
      try {
        for (const [name, text] of decodePack(pack)) texts.set(name, text)
        names = [...texts.keys()]
      } catch {
        names = null
      }
    }
    const { data, problems } = await loadTilemapData(path, doc, {
      read: async (p) => texts.get(p.slice(tilemapDataDir(path).length + 1)) ?? (names ? null : this.text(p)),
      list: names ? async () => names : undefined,
    })
    for (const p of problems) this.options.warn?.(`Tilemap chunk ${p.path} is damaged (${p.error}); that part is empty until it is repainted.`)
    return { path, doc, data }
  }

  load(path: string): Promise<LoadedTilemap | null> {
    let promise = this.loaded.get(path)
    if (!promise) {
      promise = this.fetchMap(path).then((m) => {
        if (m) this.ready.set(path, m)
        return m
      })
      this.loaded.set(path, promise)
    }
    return promise
  }

  get(path: string): LoadedTilemap | null {
    return this.ready.get(path) ?? null
  }

  whenSettled(paths: Iterable<string>, preview?: AtlasMaker): Promise<void> {
    // In Play, prepare the opening map's tiles alongside sprites and before shader compilation.
    return Promise.all([...paths].map(async (path) => {
      const map = await this.load(path)
      if (map && preview) await requestBuiltinAtlas(map.doc.look, map.doc.view, preview)
    })).then(() => undefined)
  }

  subscribe(path: string, fn: Listener): () => void {
    let set = this.listeners.get(path)
    if (!set) this.listeners.set(path, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }

  concerns(path: string): boolean {
    if (isTilemapPath(path)) return true
    for (const p of this.ready.keys()) if (path.startsWith(tilemapDataDir(p) + '/')) return true
    return false
  }

  /** A project file changed: a description reloads (everything when its size or layers changed), a chunk reloads into the live data. */
  async invalidate(path: string): Promise<void> {
    if (isTilemapPath(path) && this.ready.has(path)) {
      const current = this.ready.get(path)!
      const raw = await this.text(path)
      const parsed = raw ? parseTilemapDoc(raw) : null
      if (!parsed?.ok) return
      const same = parsed.doc.size.join() === current.doc.size.join() && parsed.doc.layers.map((l) => l.id).join() === current.doc.layers.map((l) => l.id).join()
      if (!same) {
        this.loaded.delete(path)
        this.ready.delete(path)
        const fresh = await this.load(path)
        if (fresh) this.emit(fresh)
        return
      }
      current.doc = parsed.doc
      this.emit(current)
      return
    }
    for (const map of this.ready.values()) {
      const c = parseChunkPath(map.path, path)
      if (!c) continue
      const text = await this.text(path)
      try {
        if (text) decodeChunk(map.doc, map.data, chunkKey(c.cx, c.cy), text)
        else map.data.batch(() => map.doc.layers.forEach((_, l) => map.data.setChunk(l, chunkKey(c.cx, c.cy), null)))
      } catch (error) {
        this.options.warn?.(`Tilemap chunk ${path} could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
      map.data.dirty.clear()
      this.options.onChange?.()
    }
  }

  /**
   * The editor changed a map while the game runs (`set-tilemap`, shared/play.ts): its description
   * and the cells that changed follow at once, so the running or paused game shows them. A map not
   * loaded yet takes the change when it arrives; one the game never loads ignores it.
   */
  applyLive(path: string, change: { doc?: unknown; cells?: Int32Array; chunks?: TilemapChunkCells[]; whole?: boolean }): void {
    const ready = this.ready.get(path)
    if (!ready) {
      void this.loaded.get(path)?.then((m) => m && this.applyLive(path, change))
      return
    }
    let doc = ready.doc
    if (change.doc !== undefined) {
      const parsed = parseTilemapDoc(JSON.stringify(change.doc))
      if (!parsed.ok) {
        this.options.warn?.(`Tilemap "${path}" sent from the editor is not valid: ${parsed.error}`)
        return
      }
      doc = parsed.doc
    }
    const fits = (d: TilemapData) => d.width === doc.size[0] && d.height === doc.size[1] && d.layers.length === doc.layers.length
    let data = ready.data
    if (change.whole || !fits(data)) {
      // Resized or layers changed: the map starts again from the cells sent (an older copy without them stays as it was).
      if (!change.whole) return
      data = TilemapData.forDoc(doc)
    }
    data.batch(() => {
      for (const chunk of change.chunks ?? []) {
        if (typeof chunk?.key !== 'number' || !Array.isArray(chunk.layers)) continue
        chunk.layers.forEach((cells, layer) => {
          if (layer < data.layers.length) data.setChunk(layer, chunk.key, cells instanceof Uint16Array && cells.length === CHUNK * CHUNK ? cells.slice() : null)
        })
      }
      const cells = change.cells
      if (cells instanceof Int32Array) for (let i = 0; i + 3 < cells.length; i += 4) data.set(cells[i]!, cells[i + 1]!, cells[i + 2]!, cells[i + 3]!)
    })
    data.dirty.clear()
    if (data !== ready.data) {
      // A new map for those using it (their colliders and pictures are made again).
      const next: LoadedTilemap = { path, doc, data }
      this.ready.set(path, next)
      this.loaded.set(path, Promise.resolve(next))
      this.emit(next)
    } else if (doc !== ready.doc) {
      ready.doc = doc
      this.emit(ready)
    } else this.options.onChange?.()
  }

  private emit(map: LoadedTilemap): void {
    for (const fn of this.listeners.get(map.path) ?? []) fn(map)
    this.options.onChange?.()
  }
}

function onlyWaterDiffers(a: TilemapDoc, b: TilemapDoc): boolean {
  if (a === b) return false
  const { water: _a, ...restA } = a
  const { water: _b, ...restB } = b
  return JSON.stringify(restA) === JSON.stringify(restB)
}

/** What the map's colliders are made from, besides its cells. */
function collisionSignature(doc: TilemapDoc): string {
  return JSON.stringify([doc.size, doc.view, doc.ends ?? null, doc.layers.map((l) => [l.id, l.collide]), doc.terrains, doc.tiles])
}

// --- physics ---------------------------------------------------------------------------------

export interface TilemapEntityServices {
  assets: TilemapAssets
  physics: PhysicsWorld | null
  /** Makes child objects (one-way platforms, ladders, water, hazards). */
  spawn?(spec: EntitySpec, parent: Entity): Entity
  destroy?(entity: Entity): void
  warn?(message: string): void
  onChange?(): void
  /** Reads project files (outside tilesets). */
  read?(path: string): Promise<Uint8Array | null>
}

const HALF_DEPTH = 0.5

/** How far above the map's top its end walls reach (meters): no jump or bounce clears them. */
const END_WALL_ABOVE = 60

class TilemapPhysics {
  readonly body: BodyImpl
  private readonly colliders = new Map<ChunkKey, RAPIER.Collider[]>()
  /** The unseen walls at a side map's two ends (see `mapEnds`). */
  private ends: RAPIER.Collider[] = []
  private readonly parts = new Map<ChunkKey, Entity[]>()
  readonly pending = new Set<ChunkKey>()

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly entity: PhysicsEntity,
    private readonly services: TilemapEntityServices,
  ) {
    this.body = physics.attachStatic(entity)
  }

  rebuildAll(data: TilemapData): void {
    for (let cy = 0; cy < data.chunksY; cy++) for (let cx = 0; cx < data.chunksX; cx++) this.pending.add(chunkKey(cx, cy))
  }

  /**
   * A side map's ends: a 1 m thick wall just outside each end, from below the map's bottom to well
   * above its top, so the player can't walk or jump off the ends whatever is painted there (an edit
   * that erased the edge column, a map grown or shrunk). Rebuilt with the map's size.
   */
  setEnds(doc: TilemapDoc): void {
    for (const c of this.ends) this.physics.removeShape(c)
    this.ends = []
    if (mapEnds(doc) !== 'walls') return
    const [w, h] = doc.size
    const top = END_WALL_ABOVE
    const bottom = -h - 4
    const half = (top - bottom) / 2
    const mid = (top + bottom) / 2
    for (const x of [-0.5, w + 0.5]) {
      const desc = RAPIER.ColliderDesc.cuboid(0.5, half, HALF_DEPTH).setTranslation(x, mid, 0).setFriction(0)
      this.ends.push(this.physics.addShape(this.body, desc))
    }
    this.physics.wakeAll()
  }

  flush(map: LoadedTilemap, resolver: TilemapImpl['resolver']): void {
    if (!this.pending.size || !resolver) return
    for (const key of this.pending) this.rebuild(map, resolver, key)
    this.pending.clear()
    this.physics.wakeAll()
  }

  private rebuild(map: LoadedTilemap, resolver: NonNullable<TilemapImpl['resolver']>, key: ChunkKey): void {
    for (const c of this.colliders.get(key) ?? []) this.physics.removeShape(c)
    this.colliders.delete(key)
    for (const e of this.parts.get(key) ?? []) this.services.destroy?.(e)
    this.parts.delete(key)
    const [cx, cy] = chunkOf(key)
    if (cx >= map.data.chunksX || cy >= map.data.chunksY) return
    const shapes = chunkShapes(map.doc, map.data, resolver, cx, cy)
    const list: RAPIER.Collider[] = []
    for (const r of shapes.solid) {
      const desc = RAPIER.ColliderDesc.cuboid(r.w / 2, r.h / 2, HALF_DEPTH).setTranslation(r.x + r.w / 2, -(r.y + r.h / 2), 0).setFriction(0.4)
      list.push(this.physics.addShape(this.body, desc))
    }
    for (const s of shapes.slopes) {
      const x0 = s.x
      const x1 = s.x + 1
      const yb = -(s.y + 1)
      const yt = -s.y
      const pts = s.rises === 'right' ? [x0, yb, x1, yb, x1, yt] : [x0, yb, x1, yb, x0, yt]
      const verts: number[] = []
      for (let i = 0; i < 6; i += 2) verts.push(pts[i]!, pts[i + 1]!, -HALF_DEPTH, pts[i]!, pts[i + 1]!, HALF_DEPTH)
      const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(verts))
      if (desc) list.push(this.physics.addShape(this.body, desc.setFriction(0.4)))
    }
    this.colliders.set(key, list)
    const spawn = this.services.spawn
    if (!spawn) return
    const made: Entity[] = []
    const part = (name: string, r: { x: number; y: number; w: number; h: number }, trigger: boolean, behaviors: Record<string, object>, tags: string[], top = false) => {
      const h = top ? 0.3 : r.h
      const cy = top ? -(r.y + h / 2) : -(r.y + r.h / 2)
      made.push(spawn({
        name,
        transform: { position: [r.x + r.w / 2, cy, 0] },
        components: { collider: { shape: 'box', size: [r.w, h, 1], trigger }, body: { kind: 'static' }, behaviors, tags: ['tilemap-part', ...tags] } as EntitySpec['components'],
      }, this.entity.api))
    }
    for (const r of shapes.oneWay) part('Tiles: one-way', r, false, { OneWayPlatform: {} }, ['one-way'], true)
    for (const r of shapes.ladder) part('Tiles: ladder', r, true, { Ladder: {} }, ['ladder'])
    for (const r of shapes.water) part('Tiles: water', r, true, {}, ['water'])
    for (const r of shapes.hazard) part('Tiles: hazard', r, true, {}, ['hazard'])
    if (made.length) this.parts.set(key, made)
  }

  dispose(): void {
    for (const list of this.colliders.values()) for (const c of list) this.physics.removeShape(c)
    this.colliders.clear()
    for (const c of this.ends) this.physics.removeShape(c)
    this.ends = []
    for (const list of this.parts.values()) for (const e of list) this.services.destroy?.(e)
    this.parts.clear()
  }
}

// --- the map object ----------------------------------------------------------------------------

const _v = new Vector3()

export class TilemapImpl implements Tilemap {
  readonly view: TilemapView
  private map: LoadedTilemap | null = null
  /** The description and cells shown now (the loaded map's are changed in place when the editor changes them). */
  private shown: TilemapDoc | null = null
  private shownData: TilemapData | null = null
  private physics: TilemapPhysics | null = null
  private walk: WalkGrid | null = null
  private walkStale = new Set<ChunkKey>()
  private wet: WetTiles | null = null
  private readonly taken = new Set<number>()
  private readonly changeListeners = new Set<(cells: { x: number; y: number; w: number; h: number }) => void>()
  private unsubscribe: (() => void) | null = null
  private disposed = false
  private readonly dataListener = (keys: ReadonlySet<ChunkKey>) => {
    for (const k of keys) {
      this.physics?.pending.add(k)
      this.walkStale.add(k)
    }
  }

  constructor(
    private readonly entity: PhysicsEntity,
    readonly component: TilemapComponent,
    private readonly services: TilemapEntityServices,
  ) {
    this.view = new TilemapView({ onChange: services.onChange, read: services.read, warn: services.warn ? (message) => services.warn!(`Entity "${entity.name}" ${message}`) : undefined })
    this.view.object.userData.entityId = entity.id
  }

  get resolver() {
    return this.view.resolver
  }

  get object(): Object3D {
    return this.view.object
  }

  get body() {
    return this.physics?.body ?? null
  }

  start(): void {
    const file = this.component.file
    if (!file || this.unsubscribe || this.disposed) return
    this.unsubscribe = this.services.assets.subscribe(file, (m) => !this.disposed && this.use(m))
    const now = this.services.assets.get(file)
    if (now) this.use(now)
    else void this.services.assets.load(file).then((m) => m && !this.disposed && this.use(m))
  }

  private use(map: LoadedTilemap): void {
    const before = this.shown
    const sameData = this.shownData === map.data
    if (!sameData) {
      this.shownData?.listeners.delete(this.dataListener)
      map.data.listeners.add(this.dataListener)
    }
    this.map = map
    this.shown = map.doc
    this.shownData = map.data
    // Only the water's settings changed (a slider dragged in the paused game): the water follows, tiles and colliders stay.
    if (sameData && before && onlyWaterDiffers(before, map.doc)) {
      this.view.setWaterDoc(map.doc)
      return
    }
    this.view.setMap(map.doc, map.data)
    this.walk = null
    // Colliders depend on the cells, terrains, layers and ends, not on how the map looks (sway, light, cycles).
    if (sameData && before && collisionSignature(before) === collisionSignature(map.doc)) return
    if (this.services.physics && this.component.collider !== false) {
      this.physics ??= new TilemapPhysics(this.services.physics, this.entity, this.services)
      this.physics.rebuildAll(map.data)
      this.physics.setEnds(map.doc)
      this.physicsSheets = this.view.sheetsLoaded
    }
  }

  /** Outside tilesets of the map still loading (their cells get their meaning, and colliders, when they arrive). */
  get loadingTilesets(): boolean {
    return this.view.loadingTilesets
  }

  /** Outside tilesets loaded when the colliders were last built from scratch. */
  private physicsSheets = 0

  /** Colliders of changed chunks (and new parts). Call once a frame, outside the physics step. */
  flushPhysics(): void {
    if (!this.map || !this.physics) return
    // An outside tileset arrived after the colliders were built: what its cells mean (solid ground, a
    // one-way ledge, water) is known only now, so every chunk is built again.
    if (this.physicsSheets !== this.view.sheetsLoaded) {
      this.physicsSheets = this.view.sheetsLoaded
      this.physics.rebuildAll(this.map.data)
    }
    this.physics.flush(this.map, this.view.resolver)
  }

  prepare(camera: Camera | null, time: number): void {
    this.flushPhysics()
    this.view.prepare(camera, time)
  }

  // --- coordinates --------------------------------------------------------------------------

  private origin(): Vector3 {
    this.entity.object3D.updateWorldMatrix(true, false)
    return _v.setFromMatrixPosition(this.entity.object3D.matrixWorld)
  }

  get ready(): boolean {
    return !!this.map
  }
  get width(): number {
    return this.map?.doc.size[0] ?? 0
  }
  get height(): number {
    return this.map?.doc.size[1] ?? 0
  }
  get kind(): string {
    return this.map?.doc.view ?? 'top'
  }

  cellAt(x: number, y: number): { x: number; y: number } {
    const o = this.origin()
    return { x: Math.floor(x - o.x), y: Math.floor(o.y - y) }
  }

  cellToWorld(cx: number, cy: number, target = new Vector3()): Vector3 {
    const o = this.origin()
    return target.set(o.x + cx + 0.5, o.y - cy - 0.5, o.z)
  }

  private toCell(p: Vector3 | [number, number]): { x: number; y: number } {
    return Array.isArray(p) ? this.cellAt(p[0], p[1]) : this.cellAt(p.x, p.y)
  }

  // --- queries -------------------------------------------------------------------------------

  infoAt(x: number, y: number): TileInfo {
    const m = this.map
    const r = this.view.resolver
    if (!m || !r) return { terrain: '', layers: [], blocks: false, oneWay: false, ladder: false, water: false, hazard: false, slope: null, surface: '', cost: 1 }
    const c = this.cellAt(x, y)
    const info = cellInfo(m.doc, m.data, r, c.x, c.y, false) as TileInfo
    if (info.water && m.doc.view !== 'side') {
      // A project's own shore tiles may be wet in one corner only: this very point counts.
      if (this.wet?.resolver !== r || this.wet.data !== m.data || this.wet.doc !== m.doc) this.wet = new WetTiles(m.doc, m.data, r)
      const o = this.origin()
      info.water = this.wet.wetAt(c.x, c.y, x - o.x - c.x, o.y - y - c.y)
    }
    return info
  }

  terrainAt(x: number, y: number, layer?: string): string {
    const m = this.map
    if (!m) return ''
    if (!layer) return this.infoAt(x, y).terrain
    const c = this.cellAt(x, y)
    const li = m.doc.layers.findIndex((l) => l.id === layer)
    if (li < 0) return ''
    const v = m.data.get(li, c.x, c.y)
    return v ? (v < 256 ? (m.doc.terrains[v - 1]?.id ?? '') : (m.doc.tiles[v - 256] ?? '')) : ''
  }

  tileAt(x: number, y: number, layer?: string): string {
    return this.terrainAt(x, y, layer)
  }

  private grid(): WalkGrid | null {
    const m = this.map
    const r = this.view.resolver
    if (!m || !r) return null
    if (!this.walk) {
      this.walk = WalkGrid.build(m.doc, m.data, r)
      this.walkStale.clear()
    } else if (this.walkStale.size) {
      for (const k of this.walkStale) {
        const [cx, cy] = chunkOf(k)
        this.walk.updateChunk(m.doc, m.data, r, cx, cy)
      }
      this.walkStale.clear()
    }
    return this.walk
  }

  isWalkable(x: number, y: number): boolean {
    const c = this.cellAt(x, y)
    return !!this.grid()?.walkable(c.x, c.y) && !this.taken.has(c.y * 65536 + c.x)
  }

  blocked(x: number, y: number): boolean {
    const c = this.cellAt(x, y)
    if (this.taken.has(c.y * 65536 + c.x)) return true
    return this.infoAt(x, y).blocks
  }

  markBlocked(x: number, y: number, size: [number, number] = [1, 1], blocked = true): void {
    const c = this.cellAt(x, y)
    const x0 = c.x - Math.floor((size[0] - 1) / 2)
    for (let dy = 0; dy < size[1]; dy++) for (let dx = 0; dx < size[0]; dx++) {
      const k = (c.y - dy) * 65536 + x0 + dx
      if (blocked) this.taken.add(k)
      else this.taken.delete(k)
    }
  }

  walkable(x: number, y: number, radius = 0.3): boolean {
    if (!this.isWalkable(x, y)) return false
    if (radius <= 0.5) return true
    const r = Math.ceil(radius - 0.5)
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!this.isWalkable(x + dx, y + dy)) return false
    return true
  }

  findPath(from: { x: number; y: number } | [number, number], to: { x: number; y: number } | [number, number], options: PathOptions = {}): Vector3[] | null {
    const grid = this.grid()
    const m = this.map
    if (!grid || !m) return null
    const a = Array.isArray(from) ? this.cellAt(from[0], from[1]) : this.cellAt(from.x, from.y)
    const b = Array.isArray(to) ? this.cellAt(to[0], to[1]) : this.cellAt(to.x, to.y)
    const wide = (options.radius ?? 0.3) > 0.5 ? Math.ceil((options.radius ?? 0.3) - 0.5) : 0
    const avoid = options.avoid?.length ? new Set(options.avoid) : null
    const cells = findPath(grid, a.x, a.y, b.x, b.y, {
      diagonal: options.diagonal,
      maxCells: options.maxCells ?? options.maxSteps ?? 4000 * 8,
      blocked: (x, y) => this.taken.has(y * 65536 + x) || (wide > 0 && !nearFree(grid, x, y, wide)) || (!!avoid && m.doc.layers.some((_, l) => {
        const v = m.data.get(l, x, y)
        return !!v && v < 256 && avoid.has(m.doc.terrains[v - 1]?.id ?? '')
      })),
    })
    return cells ? cells.map(([x, y]) => this.cellToWorld(x, y)) : null
  }

  // --- changes while playing -----------------------------------------------------------------

  setTerrain(x: number, y: number, terrain: string, layer?: string): void {
    const c = this.cellAt(x, y)
    this.fillCells(c.x, c.y, 1, 1, terrain, layer)
  }

  fillCells(cx: number, cy: number, w: number, h: number, terrain: string, layer?: string): void {
    const m = this.map
    if (!m) return
    let v = EMPTY
    if (terrain) {
      const known = m.doc.terrains.length
      v = terrainValue(m.doc, terrain)
      if (m.doc.terrains.length !== known) this.view.setMap(m.doc, m.data)
    }
    const li = layerIndex(m.doc, layer, terrain || undefined)
    m.data.batch(() => {
      for (let y = cy; y < cy + h; y++) for (let x = cx; x < cx + w; x++) m.data.set(li, x, y, v)
    })
    m.data.dirty.clear()
    for (const fn of this.changeListeners) fn({ x: cx, y: cy, w, h })
  }

  onChange(fn: (cells: { x: number; y: number; w: number; h: number }) => void): () => void {
    this.changeListeners.add(fn)
    return () => void this.changeListeners.delete(fn)
  }

  // --- places ----------------------------------------------------------------------------------

  private placeOf(p: Place): MapPlace {
    const w = p.w ?? 1
    const h = p.h ?? 1
    const facing = p.facing ?? null
    // Bottom-center of the footprint, on the door side for buildings.
    let wx = p.x + w / 2
    let wy = p.y + h
    if (facing === 'up') wy = p.y
    else if (facing === 'left') {
      wx = p.x
      wy = p.y + h / 2
    } else if (facing === 'right') {
      wx = p.x + w
      wy = p.y + h / 2
    }
    const o = this.origin()
    return {
      id: p.id,
      kind: p.kind,
      tags: p.tags ?? [],
      facing,
      side: p.side ?? null,
      cell: { x: p.x, y: p.y, w, h },
      world: new Vector3(o.x + wx, o.y - wy, o.z),
      size: new Vector2(w, h),
      points: (p.points ?? []).map(([x, y]) => new Vector3(o.x + x + 0.5, o.y - y - 0.5, o.z)),
    }
  }

  places(kind?: string, tag?: string): MapPlace[] {
    const list = this.map?.doc.places ?? []
    return list.filter((p) => (!kind || p.kind === kind) && (!tag || (p.tags ?? []).includes(tag))).map((p) => this.placeOf(p))
  }

  place(id: string): MapPlace | null {
    const p = this.map?.doc.places.find((q) => q.id === id)
    return p ? this.placeOf(p) : null
  }

  findSpot(options: FindSpotOptions = {}): { x: number; y: number; world: Vector3 } | null {
    const m = this.map
    if (!m) return null
    const [w, h] = options.size ?? [1, 1]
    const on = options.on ? new Set(options.on) : null
    const avoid = new Set(options.avoid ?? ['path', 'water', 'deep-water', 'stone-floor'])
    let x0 = 0
    let y0 = 0
    let x1 = m.doc.size[0] - w
    let y1 = m.doc.size[1] - h
    if (options.kind) {
      const area = m.doc.places.find((p) => p.kind === options.kind && (!options.tag || (p.tags ?? []).includes(options.tag)))
      if (!area) return null
      x0 = area.x
      y0 = area.y
      x1 = area.x + (area.w ?? 1) - w
      y1 = area.y + (area.h ?? 1) - h
    }
    let cx = (x0 + x1) / 2
    let cy = (y0 + y1) / 2
    let radius = Infinity
    if (options.near) {
      const c = this.toCell(options.near)
      cx = c.x
      cy = c.y
      radius = options.radius ?? 12
    }
    const r = this.view.resolver
    if (!r) return null
    const ok = (x: number, y: number) => {
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
        const xx = x + dx
        const yy = y + dy
        if (this.taken.has(yy * 65536 + xx)) return false
        const info = cellInfo(m.doc, m.data, r, xx, yy)
        if (info.blocks || info.water || info.hazard) return false
        if (on && !info.layers.some((l) => on.has(l.terrain))) return false
        if (info.layers.some((l) => avoid.has(l.terrain))) return false
      }
      return true
    }
    // Rings outwards from the center, a seeded start angle so several asks spread out.
    let seed = (options.seed ?? 1) * 2654435761
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296)
    const maxR = Math.min(radius, Math.max(x1 - x0, y1 - y0) + 1)
    for (let ring = 0; ring <= maxR; ring++) {
      const cands: [number, number][] = []
      for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue
        const x = Math.round(cx + dx)
        const y = Math.round(cy + dy)
        if (x < x0 || y < y0 || x > x1 || y > y1) continue
        cands.push([x, y])
      }
      for (let i = cands.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1))
        ;[cands[i], cands[j]] = [cands[j]!, cands[i]!]
      }
      for (const [x, y] of cands) if (ok(x, y)) {
        const o = this.origin()
        return { x, y, world: new Vector3(o.x + x + w / 2, o.y - y - h, o.z) }
      }
    }
    return null
  }

  /** The map as loaded (the editor and tools). */
  get loaded(): LoadedTilemap | null {
    return this.map
  }

  toJSON(): string {
    return `Tilemap(${this.component.file})`
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe?.()
    this.map?.data.listeners.delete(this.dataListener)
    this.physics?.dispose()
    this.view.dispose()
  }
}

function nearFree(grid: WalkGrid, x: number, y: number, r: number): boolean {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!grid.walkable(x + dx, y + dy)) return false
  return true
}

/** The CHUNK size, for callers that convert. */
export const TILEMAP_CHUNK = CHUNK
