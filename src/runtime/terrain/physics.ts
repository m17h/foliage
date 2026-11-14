/**
 * A terrain in physics: the ground as Rapier heightfields, one per tile of
 * 128 x 128 cells (so a change rebuilds only the tiles it touched), plus
 * colliders for scattered objects whose type asks for one (tree trunks as
 * cylinders, rocks as balls), all on one static body of the terrain entity.
 *
 * Rapier's heightfield is centered on its collider with rows along Z and
 * columns along X, stored column by column: height(row i, column j) is
 * `heights[i + j * (rows + 1)]` (checked in physics.test.ts).
 */
import { keptAtDensity } from '@shared/terrain/density'
import RAPIER from '@dimforge/rapier3d-compat'
import { TILE, type TerrainDoc } from '@shared/terrain/format'
import { tileKey, type SampleRect, type TerrainData, type TileKey } from '@shared/terrain/data'
import type { BodyImpl, PhysicsEntity, PhysicsWorld } from '../physics/world'
import { builtinShape, type BuiltinShape } from './builtins'

/** Rapier heights of the cells [cx0, cx1) x [cz0, cz1) (samples one more each way). */
export function heightfieldHeights(data: TerrainData, cx0: number, cz0: number, cx1: number, cz1: number): Float32Array {
  const rows = cz1 - cz0
  const cols = cx1 - cx0
  const out = new Float32Array((rows + 1) * (cols + 1))
  for (let j = 0; j <= cols; j++) {
    for (let i = 0; i <= rows; i++) out[i + j * (rows + 1)] = data.heights[(cz0 + i) * data.n + cx0 + j]!
  }
  return out
}

export class TerrainPhysics {
  readonly body: BodyImpl
  private readonly ground = new Map<TileKey, RAPIER.Collider>()
  private readonly objects = new Map<TileKey, RAPIER.Collider[]>()
  private doc: TerrainDoc | null = null
  private data: TerrainData | null = null
  private readonly pendingGround = new Set<TileKey>()
  private readonly pendingObjects = new Set<TileKey>()
  private readonly listener = (kind: 'h' | 'p' | 'c' | 'o', rect: SampleRect | null, key?: TileKey) => {
    if (kind === 'h' && rect) this.markGround(rect)
    else if (kind === 'o' && key !== undefined) this.pendingObjects.add(key)
  }

  constructor(
    private readonly physics: PhysicsWorld,
    entity: PhysicsEntity,
    private readonly options: { ground: boolean; colliderOf?: (typeId: string) => BuiltinShape['collider'] | null },
  ) {
    this.body = physics.attachStatic(entity)
  }

  setTerrain(doc: TerrainDoc, data: TerrainData): void {
    if (data !== this.data) {
      this.data?.listeners.delete(this.listener)
      data.listeners.add(this.listener)
      this.clear()
    }
    this.doc = doc
    this.data = data
    for (let tz = 0; tz < data.tilesPerSide; tz++) {
      for (let tx = 0; tx < data.tilesPerSide; tx++) {
        this.pendingGround.add(tileKey(tx, tz))
        this.pendingObjects.add(tileKey(tx, tz))
      }
    }
    this.flush()
  }

  private markGround(rect: SampleRect): void {
    const data = this.data
    if (!data) return
    const cells = data.resolution
    const tiles = Math.ceil(cells / TILE)
    const tx0 = Math.max(0, Math.floor((rect.x0 - 1) / TILE))
    const tz0 = Math.max(0, Math.floor((rect.z0 - 1) / TILE))
    const tx1 = Math.min(tiles - 1, Math.floor(rect.x1 / TILE))
    const tz1 = Math.min(tiles - 1, Math.floor(rect.z1 / TILE))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      this.pendingGround.add(tileKey(tx, tz))
      // Objects on changed ground move with it.
      this.pendingObjects.add(tileKey(tx, tz))
    }
  }

  /** A new description whose object colliders may differ (a density slider settled): rebuilds only the objects. */
  setObjects(doc: TerrainDoc): void {
    const data = this.data
    this.doc = doc
    if (!data) return
    for (let tz = 0; tz < data.tilesPerSide; tz++) for (let tx = 0; tx < data.tilesPerSide; tx++) this.pendingObjects.add(tileKey(tx, tz))
    this.flush()
  }

  /** Rebuilds what changed. Cheap when nothing did; call before each physics step. */
  flush(): void {
    const data = this.data
    const doc = this.doc
    if (!data || !doc) return
    // Bodies resting on changed ground would sleep through it (stay sunk in a new hill, float over a dug hole).
    if (this.pendingGround.size || this.pendingObjects.size) this.physics.wakeAll()
    if (this.options.ground) {
      for (const key of this.pendingGround) {
        this.buildGround(key)
        // Raised ground lifts what it would bury.
        const r = data.tileRect(key % 4096, Math.floor(key / 4096))
        const o = this.body.raw.translation()
        this.physics.liftOnto(
          { minX: o.x + data.sampleX(r.x0), maxX: o.x + data.sampleX(r.x1 - 1), minZ: o.z + data.sampleZ(r.z0), maxZ: o.z + data.sampleZ(r.z1 - 1) },
          (x, z) => (data.inside(x - o.x, z - o.z) ? o.y + data.heightAt(x - o.x, z - o.z) : null),
        )
      }
    }
    this.pendingGround.clear()
    for (const key of this.pendingObjects) this.buildObjects(key)
    this.pendingObjects.clear()
  }

  /** Tiles waiting to be rebuilt. */
  get pending(): number {
    return this.pendingGround.size + this.pendingObjects.size
  }

  private buildGround(key: TileKey): void {
    const data = this.data!
    const old = this.ground.get(key)
    if (old) this.physics.removeShape(old)
    const tx = key % 4096
    const tz = Math.floor(key / 4096)
    const cx0 = tx * TILE
    const cz0 = tz * TILE
    const cx1 = Math.min(data.resolution, cx0 + TILE)
    const cz1 = Math.min(data.resolution, cz0 + TILE)
    if (cx1 <= cx0 || cz1 <= cz0) return
    const rows = cz1 - cz0
    const cols = cx1 - cx0
    const heights = heightfieldHeights(data, cx0, cz0, cx1, cz1)
    const desc = RAPIER.ColliderDesc.heightfield(rows, cols, heights, { x: cols * data.cell, y: 1, z: rows * data.cell }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
    desc.setTranslation(data.sampleX(cx0) + (cols * data.cell) / 2, 0, data.sampleZ(cz0) + (rows * data.cell) / 2).setFriction(0.8)
    this.ground.set(key, this.physics.addShape(this.body, desc))
  }

  private buildObjects(key: TileKey): void {
    const data = this.data!
    const doc = this.doc!
    for (const collider of this.objects.get(key) ?? []) this.physics.removeShape(collider)
    this.objects.delete(key)
    const list = data.objects.get(key)
    if (!list?.length) return
    const types = new Map(doc.scatter.map((t) => [t.id, t]))
    const made: RAPIER.Collider[] = []
    for (const o of list) {
      const type = types.get(o.type)
      if (!type?.collider || type.kind !== 'object') continue
      // Hidden by the type's density: not there to bump into either.
      if (!keptAtDensity(type, o.x, o.z)) continue
      const shape = this.options.colliderOf?.(type.id) ?? builtinShape(type.source)?.collider ?? null
      if (!shape) continue
      const y = data.heightAt(o.x, o.z)
      let desc: RAPIER.ColliderDesc
      if (shape.kind === 'cylinder') {
        const half = (shape.height * o.scale) / 2
        desc = RAPIER.ColliderDesc.cylinder(half, shape.radius * o.scale).setTranslation(o.x, y + half - 0.1 * o.scale, o.z)
      } else {
        desc = RAPIER.ColliderDesc.ball(shape.radius * o.scale).setTranslation(o.x, y + shape.y * o.scale, o.z)
      }
      made.push(this.physics.addShape(this.body, desc.setFriction(0.7)))
    }
    if (made.length) this.objects.set(key, made)
  }

  /** Number of colliders (ground tiles, objects). */
  counts(): { ground: number; objects: number } {
    let objects = 0
    for (const list of this.objects.values()) objects += list.length
    return { ground: this.ground.size, objects }
  }

  private clear(): void {
    for (const c of this.ground.values()) this.physics.removeShape(c)
    for (const list of this.objects.values()) for (const c of list) this.physics.removeShape(c)
    this.ground.clear()
    this.objects.clear()
  }

  dispose(): void {
    this.data?.listeners.delete(this.listener)
    // The world may have removed the body (and its colliders) already, when the entity was destroyed.
    if (this.physics.bodies.has(this.body)) {
      this.clear()
      this.physics.detach(this.body)
    } else {
      this.ground.clear()
      this.objects.clear()
    }
  }
}
