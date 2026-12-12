/**
 * Terrains in the running game: loading terrain files (description and
 * tiles) from the project, reloading only the tiles that changed while the
 * game runs in the editor, and the `Terrain` object game code uses.
 */
import { Vector3, type Camera, type Object3D, type WebGLRenderer } from 'three'
import { TILE_PACK, parseTerrainDoc, parseTilePath, isTerrainPath, terrainDataDir, type TerrainComponent, type TerrainDoc } from '@shared/terrain/format'
import { tileKey, type TerrainData } from '@shared/terrain/data'
import { clearTile, decodeTile, loadTerrainData } from '@shared/terrain/tiles'
import type { PhysicsEntity, PhysicsWorld } from '../physics/world'
import type { ModelAssets } from '../render/models'
import type { Terrain, TerrainHit, TerrainObject } from './api'
import { TerrainPhysics } from './physics'
import { TerrainView } from './view'

export interface LoadedTerrain {
  path: string
  doc: TerrainDoc
  data: TerrainData
}

export interface TerrainAssetsOptions {
  url(path: string): string
  /** How files are read (default: fetch through `url`); null for a missing file. */
  read?(path: string): Promise<Uint8Array | null>
  hasPack?(path: string): boolean
  onChange?(): void
  warn?(message: string): void
}

/** `live`: a slider is still being dragged (colliders wait until it settles). */
type Listener = (terrain: LoadedTerrain, options?: { live?: boolean }) => void

/** Terrain files of a game, by path, loaded once and kept in step with the files. */
export class TerrainAssets {
  private readonly loaded = new Map<string, Promise<LoadedTerrain | null>>()
  private readonly ready = new Map<string, LoadedTerrain>()
  private readonly listeners = new Map<string, Set<Listener>>()

  constructor(private readonly options: TerrainAssetsOptions) {}

  private async bytes(path: string): Promise<Uint8Array | null> {
    if (path.endsWith('/' + TILE_PACK) && this.options.hasPack?.(path) === false) return null
    if (this.options.read) return this.options.read(path)
    try {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      if (response.ok) return new Uint8Array(await response.arrayBuffer())
      await response.body?.cancel()
      return null
    } catch {
      return null
    }
  }

  private async fetchTerrain(path: string): Promise<LoadedTerrain | null> {
    const raw = await this.bytes(path)
    if (!raw) {
      this.options.warn?.(`Terrain "${path}" was not found.`)
      return null
    }
    const parsed = parseTerrainDoc(new TextDecoder().decode(raw))
    if (!parsed.ok) {
      this.options.warn?.(`Terrain "${path}" is not valid: ${parsed.error}`)
      return null
    }
    const { data, problems } = await loadTerrainData(path, parsed.doc, { read: (p) => this.bytes(p) })
    for (const p of problems) this.options.warn?.(`Terrain tile ${p.path} is damaged (${p.error}); that part is flat until it is repainted.`)
    return { path, doc: parsed.doc, data }
  }

  load(path: string): Promise<LoadedTerrain | null> {
    let promise = this.loaded.get(path)
    if (!promise) {
      promise = this.fetchTerrain(path).then((t) => {
        if (t) this.ready.set(path, t)
        return t
      })
      this.loaded.set(path, promise)
    }
    return promise
  }

  /** Already loaded (synchronously), or null. */
  get(path: string): LoadedTerrain | null {
    return this.ready.get(path) ?? null
  }

  whenSettled(paths: Iterable<string>): Promise<void> {
    return Promise.all([...paths].map((p) => this.load(p))).then(() => undefined)
  }

  subscribe(path: string, fn: Listener): () => void {
    let set = this.listeners.get(path)
    if (!set) this.listeners.set(path, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }

  /**
   * A project file changed: a terrain description reloads (everything when
   * its size changed), a tile reloads into the live data.
   */
  async invalidate(path: string): Promise<void> {
    if (isTerrainPath(path) && this.ready.has(path)) {
      const current = this.ready.get(path)!
      const raw = await this.bytes(path)
      const parsed = raw ? parseTerrainDoc(new TextDecoder().decode(raw)) : null
      if (!parsed?.ok) return
      if (parsed.doc.size !== current.doc.size || parsed.doc.resolution !== current.doc.resolution) {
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
    for (const terrain of this.ready.values()) {
      const tile = parseTilePath(terrain.path, path)
      if (!tile) continue
      const bytes = await this.bytes(path)
      const data = terrain.data
      try {
        if (bytes) decodeTile(data, tile.kind, tile.tx, tile.tz, bytes)
        else clearTile(data, tile.kind, tile.tx, tile.tz)
      } catch (error) {
        this.options.warn?.(`Terrain tile ${path} could not be read: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
      if (tile.kind === 'o') data.objectsChanged(tileKey(tile.tx, tile.tz))
      else data.touch(tile.kind, data.tileRect(tile.tx, tile.tz))
      // Loaded data is saved already.
      data.dirty[tile.kind].clear()
      this.options.onChange?.()
    }
  }

  /**
   * A new description for a loaded terrain, from the running game itself
   * (a slider moved): drawn at once; colliders rebuild only when something
   * they depend on changed.
   */
  setDescription(path: string, doc: TerrainDoc, live = false): void {
    const current = this.ready.get(path)
    if (!current || current.doc === doc) return
    current.doc = doc
    this.emit(current, { live })
  }

  private readonly settleListeners = new Set<() => void>()

  /** A slider drag ended: colliders that waited catch up. */
  settle(): void {
    for (const fn of [...this.settleListeners]) fn()
  }

  onSettle(fn: () => void): () => void {
    this.settleListeners.add(fn)
    return () => void this.settleListeners.delete(fn)
  }

  private emit(terrain: LoadedTerrain, options?: { live?: boolean }): void {
    for (const fn of this.listeners.get(terrain.path) ?? []) fn(terrain, options)
    this.options.onChange?.()
  }

  /** Paths whose changes concern terrains (descriptions and tile folders). */
  concerns(path: string): boolean {
    if (isTerrainPath(path)) return true
    for (const p of this.ready.keys()) if (path.startsWith(terrainDataDir(p) + '/')) return true
    return false
  }
}

const _n: [number, number, number] = [0, 1, 0]

/** What a terrain's colliders depend on in its description. */
function groundKey(doc: TerrainDoc): string {
  return JSON.stringify([doc.size, doc.resolution, doc.heightRange])
}

/** What object colliders depend on (density included: hidden objects do not collide). */
function objectsKey(doc: TerrainDoc): string {
  return JSON.stringify(doc.scatter.map((t) => [t.id, t.kind, t.collider, t.scale, t.source, t.kind === 'object' ? t.density : undefined]))
}

export interface TerrainEntityServices {
  assets: TerrainAssets
  physics: PhysicsWorld | null
  models?: ModelAssets
  url(path: string): string
  warn?(message: string): void
  onChange?(): void
}

/** One terrain entity in the game: its view, its physics and the game-code API. */
export class TerrainImpl implements Terrain {
  readonly view: TerrainView
  private physics: TerrainPhysics | null = null
  private loaded: LoadedTerrain | null = null
  private unsubscribe: (() => void) | null = null
  private disposed = false
  private groundKey = ''
  private objectsKey = ''
  private physicsData: TerrainData | null = null
  /** Object colliders wait for a slider drag to end. */
  private objectsStale = false
  private stopSettle: (() => void) | null = null

  constructor(
    private readonly entity: PhysicsEntity,
    readonly component: TerrainComponent,
    private readonly services: TerrainEntityServices,
  ) {
    this.view = new TerrainView({ url: services.url, models: services.models, onChange: services.onChange, warn: services.warn })
    this.view.setShadows(component.castShadow, component.receiveShadow)
    this.view.ground.userData.entityId = entity.id
  }

  /** Shows the terrain and builds its colliders (once the entity is placed: world matrices current). */
  start(): void {
    const file = this.component.file
    if (!file || this.unsubscribe || this.disposed) return
    this.unsubscribe = this.services.assets.subscribe(file, (t, options) => !this.disposed && this.use(t, options?.live === true))
    this.stopSettle = this.services.assets.onSettle(() => {
      if (this.disposed || !this.objectsStale || !this.loaded) return
      this.objectsStale = false
      this.objectsKey = objectsKey(this.loaded.doc)
      this.physics?.setObjects(this.loaded.doc)
    })
    const now = this.services.assets.get(file)
    if (now) this.use(now)
    else void this.services.assets.load(file).then((t) => t && !this.disposed && this.use(t))
  }

  /** The static body holding the ground and object colliders (null without physics or before loading). */
  get body() {
    return this.physics?.body ?? null
  }

  get object(): Object3D {
    return this.view.object
  }

  private use(terrain: LoadedTerrain, live = false): void {
    const sameGround = this.loaded === terrain && this.groundKey === groundKey(terrain.doc) && this.physicsData === terrain.data
    const sameObjects = this.objectsKey === objectsKey(terrain.doc)
    this.loaded = terrain
    this.view.setTerrain(terrain.doc, terrain.data)
    this.physicsData = terrain.data
    this.groundKey = groundKey(terrain.doc)
    if (sameGround && this.physics) {
      // Only the description changed (a slider: density, tints, water color): the ground stays;
      // object colliders follow the density once the drag ends.
      if (sameObjects) return
      if (live) {
        this.objectsStale = true
        return
      }
      this.objectsStale = false
      this.objectsKey = objectsKey(terrain.doc)
      this.physics.setObjects(terrain.doc)
      return
    }
    this.objectsKey = objectsKey(terrain.doc)
    this.objectsStale = false
    if (this.services.physics && this.component.collider !== false) {
      this.physics ??= new TerrainPhysics(this.services.physics, this.entity, { ground: true, colliderOf: (id) => this.view.scatter.colliderOf(id) })
      this.physics.setTerrain(terrain.doc, terrain.data)
    }
  }

  /** Applies pending collider rebuilds (after tiles reloaded). */
  flushPhysics(): void {
    if (this.physics?.pending) this.physics.flush()
  }

  prepare(camera: Camera, renderer: WebGLRenderer | null, time: number): void {
    this.view.prepare(camera, renderer, time)
  }

  // --- Terrain API -----------------------------------------------------------------------

  private origin(): Vector3 {
    this.entity.object3D.updateWorldMatrix(true, false)
    return _o.setFromMatrixPosition(this.entity.object3D.matrixWorld)
  }

  get ready(): boolean {
    return !!this.loaded
  }

  get size(): number {
    return this.loaded?.doc.size ?? 0
  }

  heightAt(x: number, z: number): number {
    const o = this.origin()
    return (this.loaded?.data.heightAt(x - o.x, z - o.z) ?? 0) + o.y
  }

  normalAt(x: number, z: number, target = new Vector3()): Vector3 {
    const o = this.origin()
    if (!this.loaded) return target.set(0, 1, 0)
    this.loaded.data.normalAt(x - o.x, z - o.z, _n)
    return target.set(_n[0], _n[1], _n[2])
  }

  slopeAt(x: number, z: number): number {
    const o = this.origin()
    return this.loaded?.data.slopeAt(x - o.x, z - o.z) ?? 0
  }

  layerAt(x: number, z: number): string {
    const t = this.loaded
    if (!t) return ''
    const o = this.origin()
    if (!t.data.inside(x - o.x, z - o.z)) return ''
    return t.doc.layers[t.data.dominantLayerAt(x - o.x, z - o.z, t.doc.layers.length)]?.id ?? ''
  }

  layersAt(x: number, z: number): Record<string, number> {
    const t = this.loaded
    const out: Record<string, number> = {}
    if (!t) return out
    const o = this.origin()
    const weights = t.data.paintAt(x - o.x, z - o.z, t.doc.layers.length)
    for (const [i, layer] of t.doc.layers.entries()) if (weights[i]! > 0) out[layer.id] = Math.round(weights[i]! * 1000) / 1000
    return out
  }

  contains(x: number, z: number): boolean {
    const o = this.origin()
    return !!this.loaded?.data.inside(x - o.x, z - o.z)
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance = 10000): TerrainHit | null {
    const t = this.loaded
    if (!t) return null
    const o = this.origin()
    const hit = t.data.raycast(origin.x - o.x, origin.y - o.y, origin.z - o.z, direction.x, direction.y, direction.z, maxDistance)
    if (!hit) return null
    t.data.normalAt(hit.x, hit.z, _n)
    return { point: new Vector3(hit.x + o.x, hit.y + o.y, hit.z + o.z), normal: new Vector3(_n[0], _n[1], _n[2]), distance: hit.distance }
  }

  objectsNear(x: number, z: number, radius: number, type?: string): TerrainObject[] {
    const t = this.loaded
    if (!t) return []
    const o = this.origin()
    const sources = new Map(t.doc.scatter.map((s) => [s.id, s.source]))
    return t.data.objectsNear(x - o.x, z - o.z, radius, type ? new Set([type]) : undefined).map((item) => ({
      type: item.type,
      source: sources.get(item.type) ?? item.type,
      position: new Vector3(item.x + o.x, t.data.heightAt(item.x, item.z) + o.y, item.z + o.z),
      rotation: item.rot,
      scale: item.scale,
    }))
  }

  get waterLevel(): number | null {
    const t = this.loaded
    return t?.doc.water.enabled ? t.doc.water.level + this.origin().y : null
  }

  isUnderwater(point: Vector3): boolean {
    const level = this.waterLevel
    return level !== null && point.y < level && point.y > this.heightAt(point.x, point.z) - 0.01
  }

  toJSON(): string {
    return `Terrain(${this.component.file})`
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe?.()
    this.stopSettle?.()
    this.physics?.dispose()
    this.view.dispose()
  }
}

const _o = new Vector3()
