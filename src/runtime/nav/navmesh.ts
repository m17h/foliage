/**
 * The navmesh of a 3D scene and the crowd that walks it.
 *
 * Bake: every static, solid collider (walls, buildings, Shapes, terrain
 * heightfields and their tree trunks and rocks; not triggers, not moving or
 * character bodies) is turned into triangles (geometry.ts), and Recast
 * builds a tiled navmesh for one walker size: the biggest character the
 * game walks (radius, height), the step it climbs and the slope it walks up
 * (from the mover's settings). Tiles are built a few at a time per frame
 * (within a time budget) so the game never hitches, nearest the walkers
 * first. Ground under water is left out.
 *
 * Changes: the static colliders are checked a few times a second; when one
 * appears, goes, moves, turns into a trigger (a door opening) or back, only
 * the tiles it touched (before and after) are built again. Something new
 * outside the baked area bakes the whole scene again.
 *
 * Crowd: walkers are DetourCrowd agents, so they steer around each other
 * (and around the player and other characters, which join as agents the
 * crowd only reads). The crowd never moves anyone: each fixed step, every
 * agent is put where physics has it, the crowd plans one step (path
 * following, avoidance, no overlapping), and the step it planned becomes
 * the velocity its physics character is asked for (mover.ts), so walls,
 * steps, falling and knockback work as before.
 */
import { Vector3 } from 'three'
import type * as Core from '@recast-navigation/core'
import type { Entity, Game } from '../api'
import type { BodyImpl, PhysicsWorld } from '../physics/world'
import { colliderExtent } from '../character2d/probe'
import { appendPiece, overlaps, pieceOf, TriangleSink, type Box, type Piece, type Rect } from './geometry'
import { loadRecast, recastFailure, recastNow, type Recast } from './recast'

export type NavStatus = 'off' | 'loading' | 'baking' | 'ready' | 'failed'

/** A walker's size and how it moves (what the navmesh is baked for). */
export interface WalkerSize {
  radius: number
  height: number
}

/** What the crowd needs from a walker (NavAgent). */
export interface CrowdUser {
  readonly entity: Entity
  readonly options: { radius: number; height: number; spacing?: number }
}

export interface Member {
  user: CrowdUser
  agent: Core.CrowdAgent | null
  /** Its feet below its position (m, negative). */
  bottom: number
  /** Where physics had it at the last crowd step. */
  readonly last: Vector3
  /** The velocity the crowd planned for it this step (m/s, world). */
  readonly velocity: Vector3
  /** Where its move target was asked for (NaN: none). */
  readonly target: Vector3
  targetAt: number
  /** The crowd step it last steered in. */
  usedStep: number
  speed: number
  /** No navmesh under it (on a crate, outside the baked area): the grid search steers it. */
  offMesh: boolean
  retryAt: number
}

interface BodyRecord {
  sig: number[]
  /** Pieces by collider handle. */
  pieces: Map<number, Piece>
  /** Terrains and other bodies made of many shapes: their handles are checked now and then. */
  custom: boolean
  handlesAt: number
}

interface Settings {
  radius: number
  height: number
  climb: number
  slope: number
  cs: number
  ch: number
  tileCells: number
  tileWorld: number
  border: number
  minX: number
  minZ: number
  minY: number
  maxY: number
  tilesX: number
  tilesZ: number
  /** The area was cut down to a window around the walkers (very big worlds). */
  windowed: boolean
}

/** Up to this many voxel columns are baked (bigger worlds get coarser cells, then a window around the walkers). */
const MAX_CELLS = 12_000_000
const DEFAULT_RADIUS = 0.4
const DEFAULT_HEIGHT = 1.8
/** The 3D mover's step height and steepest slope (mover.ts: 0.35 m, 0.87 rad). */
const CLIMB = 0.35
const SLOPE_DEGREES = 48
/** Milliseconds of baking per frame. */
export const BUDGET_MS = 4
let bakeBudgetMs = BUDGET_MS

/**
 * Milliseconds of baking per frame for navmeshes made from now on (Infinity:
 * all at once). The test harness uses Infinity: with a time budget, how far
 * the bake gets each frame depends on how busy the machine is, so walkers
 * would switch from the grid search to the navmesh at different moments.
 */
export function setNavBakeBudget(ms: number): void {
  bakeBudgetMs = ms > 0 ? ms : BUDGET_MS
}
const CROWD_MAX = 160
/** Tiles this close to a walker (m) are built before walkers use the navmesh. */
const NEAR = 40

const _p = new Vector3()
const _q = new Vector3()

function tileKey(x: number, z: number): number {
  return z * 65536 + x
}

export class NavWorld {
  status: NavStatus = 'loading'
  /** Why the navmesh isn't there (failed), for the console and `game.nav`. */
  problem: string | null = null
  /** Grows whenever the navmesh changes (overlay lines are made again). */
  version = 0
  /** Milliseconds of baking before walkers could use the navmesh (the tiles near them), and how many tiles it has. */
  bakeMs = 0
  bakeTiles = 0
  private bakeWork = 0
  /** Milliseconds of work the whole bake took (-1 while tiles are still waiting). */
  bakeAllMs = -1
  /** Tiles near walkers still to build before walkers use the navmesh. */
  private readonly near = new Set<number>()
  private recast: Recast | null = null
  private settings: Settings | null = null
  private config: unknown = null
  navMesh: Core.NavMesh | null = null
  query: Core.NavMeshQuery | null = null
  crowd: Core.Crowd | null = null
  private readonly bodies = new Map<BodyImpl, BodyRecord>()
  private readonly index = new Map<number, Set<Piece>>()
  private readonly queue: number[] = []
  private readonly queued = new Set<number>()
  private readonly sink = new TriangleSink()
  readonly members = new Map<CrowdUser, Member>()
  /** Characters that aren't walkers (the player): agents the crowd steers around. */
  private readonly others = new Map<BodyImpl, { agent: Core.CrowdAgent; last: Vector3; bottom: number }>()
  private readonly walkers = new Set<CrowdUser>()
  private readyWaiters: ((ok: boolean) => void)[] = []
  private scanAt = 0
  private othersAt = 0
  step = 0
  private frame = -1
  private spent = 0
  private disposed = false
  /** Time spent (ms), for measurements: the crowd's steps, and baking. */
  readonly stats = { crowdMs: 0, crowdSteps: 0 }
  /** Milliseconds of baking per frame (the test harness bakes everything in one go: setNavBakeBudget). */
  budgetMs = bakeBudgetMs

  constructor(private readonly game: Game) {
    // Already loaded (an earlier scene, or the test harness): use it now rather than a tick later.
    const ready = recastNow()
    if (ready) {
      this.recast = ready
      return
    }
    void loadRecast().then((recast) => {
      if (this.disposed) return
      if (!recast) return this.fail(`the navigation library could not be loaded (${recastFailure() ?? 'unknown reason'})`)
      this.recast = recast
    })
  }

  private get physics(): PhysicsWorld {
    return this.game.physics as unknown as PhysicsWorld
  }

  /** A walker of this size will use the navmesh (the bake fits the biggest one known when it starts). */
  noteWalker(user: CrowdUser): void {
    this.walkers.add(user)
  }

  ready(): Promise<boolean> {
    if (this.status === 'ready') return Promise.resolve(true)
    if (this.status === 'failed' || this.disposed) return Promise.resolve(false)
    return new Promise((resolve) => this.readyWaiters.push(resolve))
  }

  private settle(ok: boolean): void {
    const list = this.readyWaiters
    this.readyWaiters = []
    for (const resolve of list) resolve(ok)
  }

  private fail(problem: string): void {
    this.status = 'failed'
    this.problem = problem
    console.warn(`Navigation: ${problem}. Characters find their way with the simpler grid search instead.`)
    this.free()
    this.settle(false)
  }

  // --- each fixed step ------------------------------------------------------------------------

  /** One fixed step: bake a little, notice changed walls, plan the crowd's step. */
  tick(dt: number): void {
    if (this.disposed || this.status === 'failed') return
    const now = this.game.time.elapsed
    if (this.game.time.frame !== this.frame) {
      this.frame = this.game.time.frame
      this.spent = 0
    }
    // Physics knows the level's walls once it has stepped.
    if (this.status === 'loading' && this.recast && this.game.time.frame > 2) this.begin()
    if (this.status === 'ready' && now >= this.scanAt) {
      this.scanAt = now + 0.35
      this.scan(now)
    }
    // Within the frame's budget (several fixed steps may run in one frame).
    if (this.queue.length && this.spent < this.budgetMs) this.work()
    if (this.status === 'ready' && this.crowd) {
      const t0 = performance.now()
      this.crowdStep(dt, now)
      this.stats.crowdMs += performance.now() - t0
      this.stats.crowdSteps++
    }
  }

  private work(): void {
    const start = performance.now()
    const context = new this.recast!.core.RecastBuildContext()
    try {
      while (this.queue.length) {
        const key = this.queue.shift()!
        this.queued.delete(key)
        this.near.delete(key)
        this.buildTile(key % 65536, Math.floor(key / 65536), context)
        const used = performance.now() - start
        if (this.spent + used >= this.budgetMs) break
      }
    } catch (error) {
      context.destroy()
      this.fail(`the navmesh could not be built (${error instanceof Error ? error.message : String(error)})`)
      return
    }
    context.destroy()
    const used = performance.now() - start
    this.spent += used
    this.bakeWork += used
    this.version++
    // Walkers use it once the tiles around them are built; the rest is built after, a little each frame.
    if (this.status === 'baking' && !this.near.size) this.finishBake()
    if (!this.queue.length && this.bakeAllMs < 0) this.bakeAllMs = this.bakeWork
  }

  // --- bake -----------------------------------------------------------------------------------

  /** Bakes the whole scene (again). */
  begin(): void {
    const recast = this.recast
    if (!recast || this.disposed) return
    this.free()
    this.bodies.clear()
    this.index.clear()
    this.queue.length = 0
    this.queued.clear()
    this.bakeWork = 0
    this.bakeAllMs = -1
    this.near.clear()
    const bounds: Box = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity }
    for (const body of this.physics.bodies) {
      if (!this.counts(body)) continue
      const record = this.record(body)
      this.bodies.set(body, record)
      for (const piece of record.pieces.values()) grow(bounds, piece.box)
    }
    if (!Number.isFinite(bounds.minX)) {
      // Nothing to stand on: nothing to bake; walkers keep the grid search.
      this.status = 'ready'
      this.settings = null
      this.settle(true)
      return
    }
    const size = this.walkerSize()
    let cs = Math.min(0.3, Math.max(0.1, size.radius / 2))
    const width = bounds.maxX - bounds.minX
    const depth = bounds.maxZ - bounds.minZ
    while ((width / cs) * (depth / cs) > MAX_CELLS && cs < 0.5) cs = Math.min(0.5, cs * 1.25)
    let minX = bounds.minX
    let minZ = bounds.minZ
    let maxX = bounds.maxX
    let maxZ = bounds.maxZ
    let windowed = false
    const side = Math.sqrt(MAX_CELLS) * cs
    if ((width / cs) * (depth / cs) > MAX_CELLS) {
      // A very big world: the part around the walkers.
      windowed = true
      const c = this.walkersCenter() ?? new Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
      minX = Math.max(minX, c.x - side / 2)
      maxX = Math.min(maxX, minX + side)
      minZ = Math.max(minZ, c.z - side / 2)
      maxZ = Math.min(maxZ, minZ + side)
    }
    const ch = Math.max(0.05, Math.min(0.2, cs / 2))
    const tileCells = 48
    const tileWorld = tileCells * cs
    const tilesX = Math.max(1, Math.ceil((maxX - minX) / tileWorld))
    const tilesZ = Math.max(1, Math.ceil((maxZ - minZ) / tileWorld))
    const walkableRadius = Math.ceil(size.radius / cs)
    const settings: Settings = {
      radius: size.radius,
      height: size.height,
      climb: CLIMB,
      slope: SLOPE_DEGREES,
      cs,
      ch,
      tileCells,
      tileWorld,
      border: walkableRadius + 3,
      minX,
      minZ,
      minY: bounds.minY - 2,
      maxY: bounds.maxY + 4,
      tilesX,
      tilesZ,
      windowed,
    }
    this.settings = settings
    const { core, generators } = recast
    const built = generators.buildTiledNavMeshRcConfig({
      recastConfig: {
        borderSize: 0,
        cs,
        ch,
        tileSize: tileCells,
        walkableSlopeAngle: SLOPE_DEGREES,
        walkableHeight: Math.ceil(size.height / ch),
        walkableClimb: Math.floor(CLIMB / ch),
        walkableRadius,
        maxEdgeLen: Math.round(12 / cs),
        maxSimplificationError: 1.3,
        minRegionArea: 8,
        mergeRegionArea: 20,
        maxVertsPerPoly: 6,
        detailSampleDist: 6,
        detailSampleMaxError: 1,
      },
      navMeshBounds: [[minX, settings.minY, minZ], [maxX, settings.maxY, maxZ]],
    })
    this.config = built.config
    const tileBits = Math.min(14, Math.ceil(Math.log2(Math.max(1, tilesX * tilesZ))))
    const navMesh = new core.NavMesh()
    const ok = navMesh.initTiled(core.NavMeshParams.create({ orig: { x: minX, y: settings.minY, z: minZ }, tileWidth: tileWorld, tileHeight: tileWorld, maxTiles: 1 << tileBits, maxPolys: 1 << (22 - tileBits) }))
    if (!ok) {
      navMesh.destroy()
      return this.fail('the navmesh could not be set up')
    }
    this.navMesh = navMesh
    // Pieces by tile.
    for (const record of this.bodies.values()) for (const piece of record.pieces.values()) this.indexPiece(piece, true)
    // Nearest a walker first; those within NEAR of one are built before walkers use it.
    const at: Vector3[] = []
    for (const w of this.walkers) if (!w.entity.destroyed) at.push(w.entity.getWorldPosition(new Vector3()))
    const keys: { key: number; d: number }[] = []
    for (let z = 0; z < tilesZ; z++) {
      for (let x = 0; x < tilesX; x++) {
        const cx = minX + (x + 0.5) * tileWorld
        const cz = minZ + (z + 0.5) * tileWorld
        let d = at.length ? Infinity : 0
        for (const p of at) d = Math.min(d, Math.hypot(cx - p.x, cz - p.z))
        keys.push({ key: tileKey(x, z), d })
      }
    }
    keys.sort((a, b) => a.d - b.d)
    for (const k of keys) {
      this.enqueue(k.key)
      if (k.d <= NEAR) this.near.add(k.key)
    }
    this.bakeTiles = keys.length
    this.status = 'baking'
  }

  private finishBake(): void {
    const recast = this.recast!
    const navMesh = this.navMesh!
    this.query = new recast.core.NavMeshQuery(navMesh, { maxNodes: 4096 })
    this.query.defaultQueryHalfExtents = { x: 1.5, y: 3, z: 1.5 }
    const s = this.settings!
    this.crowd = new recast.core.Crowd(navMesh, { maxAgents: CROWD_MAX, maxAgentRadius: Math.max(2, s.radius * 2) })
    this.crowd.navMeshQuery.defaultQueryHalfExtents = { x: 1.5, y: 3, z: 1.5 }
    this.bakeMs = this.bakeWork
    this.status = 'ready'
    this.scanAt = 0
    this.othersAt = 0
    for (const m of this.members.values()) {
      m.agent = null
      m.offMesh = false
      m.target.set(NaN, NaN, NaN)
    }
    this.others.clear()
    this.settle(true)
  }

  private walkerSize(): WalkerSize {
    let radius = 0
    let height = 0
    for (const w of this.walkers) {
      if (w.entity.destroyed) continue
      radius = Math.max(radius, w.options.radius)
      height = Math.max(height, w.options.height)
    }
    return { radius: Math.min(1.2, Math.max(0.2, radius || DEFAULT_RADIUS)), height: Math.min(4, Math.max(0.6, height || DEFAULT_HEIGHT)) }
  }

  private walkersCenter(): Vector3 | null {
    let n = 0
    const c = new Vector3()
    for (const w of this.walkers) {
      if (w.entity.destroyed) continue
      c.add(w.entity.getWorldPosition(_p))
      n++
    }
    return n ? c.divideScalar(n) : null
  }

  /** Static, solid, enabled: what walkers can't walk through (and walk on). */
  private counts(body: BodyImpl): boolean {
    return body.kind === 'static' && body.enabled && !body.entity.destroyed
  }

  private signature(body: BodyImpl): number[] {
    const p = body.syncedWorldPosition
    const q = body.syncedWorldQuaternion
    const s = body.syncedScale
    const c = body.collider
    return [p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z, c ? c.raw.handle : -1, c ? (c.raw.isSensor() ? 1 : 0) : body.raw.numColliders()]
  }

  private record(body: BodyImpl): BodyRecord {
    const pieces = new Map<number, Piece>()
    const raw = body.raw
    const n = raw.numColliders()
    for (let i = 0; i < n; i++) {
      const c = raw.collider(i)
      if (c.isSensor() || !c.isEnabled()) continue
      const piece = pieceOf(c)
      if (piece) pieces.set(c.handle, piece)
    }
    return { sig: this.signature(body), pieces, custom: !body.collider, handlesAt: this.game.time.elapsed }
  }

  private tileRange(box: Box | Rect, pad: number): [number, number, number, number] | null {
    const s = this.settings
    if (!s) return null
    const x0 = Math.max(0, Math.floor((box.minX - pad - s.minX) / s.tileWorld))
    const x1 = Math.min(s.tilesX - 1, Math.floor((box.maxX + pad - s.minX) / s.tileWorld))
    const z0 = Math.max(0, Math.floor((box.minZ - pad - s.minZ) / s.tileWorld))
    const z1 = Math.min(s.tilesZ - 1, Math.floor((box.maxZ + pad - s.minZ) / s.tileWorld))
    return x1 < x0 || z1 < z0 ? null : [x0, x1, z0, z1]
  }

  private indexPiece(piece: Piece, add: boolean): void {
    const s = this.settings
    if (!s) return
    const range = this.tileRange(piece.box, s.border * s.cs + 0.01)
    if (!range) return
    for (let z = range[2]; z <= range[3]; z++) {
      for (let x = range[0]; x <= range[1]; x++) {
        const key = tileKey(x, z)
        let set = this.index.get(key)
        if (add) {
          if (!set) this.index.set(key, (set = new Set()))
          set.add(piece)
        } else set?.delete(piece)
      }
    }
  }

  private enqueue(key: number): void {
    if (this.queued.has(key)) return
    this.queued.add(key)
    this.queue.push(key)
  }

  /** Builds the tiles a box touches again (pieces in it changed). */
  private dirty(box: Box): void {
    const s = this.settings
    if (!s) return
    const range = this.tileRange(box, s.border * s.cs + 0.01)
    if (!range) return
    for (let z = range[2]; z <= range[3]; z++) for (let x = range[0]; x <= range[1]; x++) this.enqueue(tileKey(x, z))
  }

  private buildTile(x: number, z: number, context: Core.RecastBuildContext): void {
    const s = this.settings!
    const { core, generators } = this.recast!
    const navMesh = this.navMesh!
    const old = navMesh.getTileRefAt(x, z, 0)
    const bmin = [s.minX + x * s.tileWorld, s.minY, s.minZ + z * s.tileWorld]
    const bmax = [bmin[0]! + s.tileWorld, s.maxY, bmin[2]! + s.tileWorld]
    const pad = s.border * s.cs
    const rect: Rect = { minX: bmin[0]! - pad, minZ: bmin[2]! - pad, maxX: bmax[0]! + pad, maxZ: bmax[2]! + pad }
    const sink = this.sink
    sink.clear()
    const terrain = this.game.terrain
    const drop = terrain ? (px: number, py: number, pz: number) => terrain.isUnderwater(_q.set(px, py + 0.3, pz)) : null
    for (const piece of this.index.get(tileKey(x, z)) ?? []) if (overlaps(piece.box, rect)) appendPiece(piece, rect, sink, piece.field ? drop : null)
    if (old) navMesh.removeTile(old)
    if (!sink.triangles) return
    const verts = new core.VerticesArray()
    const tris = new core.TrianglesArray()
    const chunky = new core.RecastChunkyTriMesh()
    try {
      verts.copy(sink.positions)
      tris.copy(sink.indices)
      if (!chunky.init(verts, tris, sink.triangles, 256)) return
      const result = generators.generateTileNavMeshData(verts, tris, this.config as never, chunky, { x, y: z, bmin, bmax } as never, { buildBvTree: true }, false, context)
      if (result.success && result.data) {
        const added = navMesh.addTile(result.data, core.Detour.DT_TILE_FREE_DATA, 0)
        if (core.statusFailed(added.status)) result.data.destroy()
      }
    } finally {
      verts.destroy()
      tris.destroy()
      chunky.destroy()
    }
  }

  // --- changes --------------------------------------------------------------------------------

  /** Notices static colliders that appeared, went, moved or became triggers, and rebuilds their tiles. */
  scan(now: number): void {
    if (!this.settings || !this.navMesh) {
      // Nothing was baked (an empty scene): bake once something solid is there.
      for (const body of this.physics.bodies) if (this.counts(body) && body.raw.numColliders()) return this.begin()
      return
    }
    const seen = new Set<BodyImpl>()
    let rebake = false
    for (const body of this.physics.bodies) {
      if (!this.counts(body)) continue
      seen.add(body)
      const record = this.bodies.get(body)
      if (!record) {
        const fresh = this.record(body)
        this.bodies.set(body, fresh)
        for (const piece of fresh.pieces.values()) rebake = this.add(piece) || rebake
        continue
      }
      const sig = this.signature(body)
      let changed = sig.some((v, i) => v !== record.sig[i])
      // Bodies of many shapes (terrains): which shapes they have, now and then.
      if (!changed && record.custom && now - record.handlesAt > 2) {
        record.handlesAt = now
        const raw = body.raw
        const n = raw.numColliders()
        let same = 0
        for (let i = 0; i < n; i++) if (record.pieces.has(raw.collider(i).handle)) same++
        changed = same !== record.pieces.size || n !== record.pieces.size
      }
      if (!changed) continue
      const fresh = this.record(body)
      for (const [handle, piece] of record.pieces) {
        const next = fresh.pieces.get(handle)
        if (next && sameBox(next.box, piece.box) && !record.sig.some((v, i) => i < 10 && v !== sig[i])) {
          fresh.pieces.set(handle, piece)
          continue
        }
        this.remove(piece)
      }
      for (const [handle, piece] of fresh.pieces) if (record.pieces.get(handle) !== piece) rebake = this.add(piece) || rebake
      this.bodies.set(body, fresh)
    }
    for (const [body, record] of this.bodies) {
      if (seen.has(body)) continue
      for (const piece of record.pieces.values()) this.remove(piece)
      this.bodies.delete(body)
    }
    if (rebake) this.begin()
  }

  /** A new piece; true when it lies outside the baked area (the scene is baked again). */
  private add(piece: Piece): boolean {
    const s = this.settings!
    const outside = !s.windowed && (piece.box.minX < s.minX - 0.5 || piece.box.minZ < s.minZ - 0.5 || piece.box.maxX > s.minX + s.tilesX * s.tileWorld + 0.5 || piece.box.maxZ > s.minZ + s.tilesZ * s.tileWorld + 0.5 || piece.box.minY < s.minY || piece.box.maxY > s.maxY)
    this.indexPiece(piece, true)
    this.dirty(piece.box)
    return outside
  }

  private remove(piece: Piece): void {
    this.indexPiece(piece, false)
    this.dirty(piece.box)
  }

  /** Builds everything again (game code moved walls physics hadn't told about). */
  rebuild(): void {
    if (this.status === 'failed' || this.disposed) return
    if (this.recast) this.begin()
  }

  /** Tiles waiting to be built. */
  get pending(): number {
    return this.queue.length
  }

  // --- crowd ----------------------------------------------------------------------------------

  /** The walker's place in the crowd (made on first use); null while there is no navmesh. */
  member(user: CrowdUser): Member | null {
    if (this.status !== 'ready' || !this.crowd || !this.settings) return null
    let m = this.members.get(user)
    if (!m) {
      const m2: Member = { user, agent: null, bottom: colliderExtent(user.entity).bottom, last: new Vector3(), velocity: new Vector3(), target: new Vector3(NaN, NaN, NaN), targetAt: -Infinity, usedStep: -1, speed: 0, offMesh: false, retryAt: 0 }
      this.members.set(user, m2)
      m = m2
    }
    if (!m.agent && this.game.time.elapsed >= m.retryAt) this.join(m)
    return m
  }

  private join(m: Member): void {
    const crowd = this.crowd!
    const e = m.user.entity
    e.getWorldPosition(_p)
    _p.y += m.bottom
    const near = this.query!.findClosestPoint(_p, { halfExtents: { x: 0.6, y: 1.5, z: 0.6 } })
    if (!near.success || !near.polyRef || crowd.getActiveAgentCount() >= CROWD_MAX - 1) {
      m.offMesh = true
      m.retryAt = this.game.time.elapsed + 0.5
      return
    }
    const r = Math.max(0.15, m.user.options.radius)
    m.agent = crowd.addAgent(near.point, {
      radius: crowdRadius(m.user),
      height: m.user.options.height,
      maxAcceleration: 60,
      maxSpeed: 4,
      collisionQueryRange: Math.max(4, r * 12),
      pathOptimizationRange: Math.max(6, r * 30),
      separationWeight: 0,
      // Anticipate turns, avoid others, optimize the path by sight and along the corridor.
      updateFlags: 1 | 2 | 8 | 16,
      obstacleAvoidanceType: 3,
    })
    e.getWorldPosition(m.last)
    m.offMesh = false
    m.target.set(NaN, NaN, NaN)
  }

  /** Asks for a move toward `goal` this step; the crowd's answer is `member.velocity` next step. */
  steer(m: Member, goal: Vector3, speed: number): boolean {
    const agent = m.agent
    if (!agent || m.offMesh) return false
    m.usedStep = this.step
    if (Math.abs(speed - m.speed) > 0.05) {
      m.speed = speed
      agent.maxSpeed = Math.max(0.1, speed)
    }
    const now = this.game.time.elapsed
    const moved = Number.isNaN(m.target.x) ? Infinity : Math.hypot(goal.x - m.target.x, goal.y - m.target.y, goal.z - m.target.z)
    const far = m.user.entity.getWorldPosition(_p).distanceTo(goal)
    if (moved > Math.max(0.35, far * 0.1) || (moved > 0.05 && now - m.targetAt > 0.5)) {
      if (!agent.requestMoveTarget(goal)) return false
      m.target.copy(goal)
      m.targetAt = now
    }
    return true
  }

  /** Where the crowd's corridor goes next (corners, world), for `NavAgent.path`. */
  corners(m: Member): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = []
    if (!m.agent) return out
    for (const c of m.agent.corners()) out.push({ x: c.x, y: c.z })
    return out
  }

  private crowdStep(dt: number, now: number): void {
    const crowd = this.crowd!
    this.step++
    if (now >= this.othersAt) {
      this.othersAt = now + 0.5
      this.refreshOthers()
    }
    let any = false
    for (const [user, m] of this.members) {
      const e = user.entity
      if (e.destroyed || !e.active) {
        if (m.agent) crowd.removeAgent(m.agent)
        m.agent = null
        if (e.destroyed) this.members.delete(user)
        continue
      }
      const agent = m.agent
      if (!agent) continue
      any = true
      e.getWorldPosition(_p)
      const raw = agent.raw
      const ax = raw.get_npos(0)
      const ay = raw.get_npos(1)
      const az = raw.get_npos(2)
      const feet = _p.y + m.bottom
      if (Math.hypot(_p.x - ax, _p.z - az) > 1.5 || Math.abs(feet - ay) > 2.5) {
        // Teleported, knocked far or fell: find the navmesh again.
        const near = this.query!.findClosestPoint(_q.set(_p.x, feet, _p.z), { halfExtents: { x: 0.6, y: 1.5, z: 0.6 } })
        if (!near.success || !near.polyRef) {
          m.offMesh = true
          crowd.removeAgent(agent)
          m.agent = null
          m.retryAt = now + 0.5
          continue
        }
        agent.teleport(near.point)
        m.target.set(NaN, NaN, NaN)
      } else {
        raw.set_npos(0, _p.x)
        raw.set_npos(1, feet)
        raw.set_npos(2, _p.z)
      }
      // The velocity physics actually gave it (avoidance plans with it).
      const vx = (_p.x - m.last.x) / dt
      const vz = (_p.z - m.last.z) / dt
      raw.set_vel(0, Number.isFinite(vx) ? vx : 0)
      raw.set_vel(1, 0)
      raw.set_vel(2, Number.isFinite(vz) ? vz : 0)
      m.last.copy(_p)
      // Spacing set live (Enemy's "Keeps apart").
      const radius = crowdRadius(user)
      if (Math.abs(agent.radius - radius) > 0.01) agent.radius = radius
      // Not steered last step (standing, attacking): no target, but still in everyone's way.
      if (m.usedStep < this.step - 1 && !Number.isNaN(m.target.x)) {
        agent.resetMoveTarget()
        m.target.set(NaN, NaN, NaN)
      }
    }
    if (!any) return
    for (const [body, o] of this.others) {
      const e = body.entity.api
      e.getWorldPosition(_p)
      const raw = o.agent.raw
      raw.set_npos(0, _p.x)
      raw.set_npos(1, _p.y + o.bottom)
      raw.set_npos(2, _p.z)
      const vx = (_p.x - o.last.x) / dt
      const vz = (_p.z - o.last.z) / dt
      o.agent.requestMoveVelocity(_q.set(Number.isFinite(vx) ? vx : 0, 0, Number.isFinite(vz) ? vz : 0))
      raw.set_vel(0, _q.x)
      raw.set_vel(1, 0)
      raw.set_vel(2, _q.z)
      o.last.copy(_p)
    }
    crowd.update(dt)
    for (const m of this.members.values()) {
      const agent = m.agent
      if (!agent) continue
      if (agent.state() === 0) {
        // DT_CROWDAGENT_STATE_INVALID: not on the navmesh.
        m.offMesh = true
        crowd.removeAgent(agent)
        m.agent = null
        m.retryAt = now + 0.5
        continue
      }
      const raw = agent.raw
      let vx = (raw.get_npos(0) - m.last.x) / dt
      let vz = (raw.get_npos(2) - m.last.z) / dt
      const top = Math.max(1, m.speed * 1.5)
      const l = Math.hypot(vx, vz)
      if (l > top) {
        vx *= top / l
        vz *= top / l
      }
      m.velocity.set(vx, 0, vz)
    }
  }

  /** The player and other characters the crowd doesn't steer join as agents it steers around. */
  private refreshOthers(): void {
    const crowd = this.crowd!
    const mine = new Set<Entity>()
    for (const m of this.members.keys()) mine.add(m.entity)
    for (const w of this.walkers) mine.add(w.entity)
    const seen = new Set<BodyImpl>()
    for (const body of this.physics.bodies) {
      if (!body.character || !body.enabled || body.entity.destroyed || mine.has(body.entity.api)) continue
      seen.add(body)
      if (this.others.has(body)) continue
      if (crowd.getActiveAgentCount() >= CROWD_MAX - 1) break
      const e = body.entity.api
      const extent = colliderExtent(e)
      e.getWorldPosition(_p)
      const agent = crowd.addAgent({ x: _p.x, y: _p.y + extent.bottom, z: _p.z }, {
        radius: Math.max(0.2, extent.halfWidth) + 0.05,
        height: Math.max(0.5, extent.height),
        maxAcceleration: 1000,
        maxSpeed: 50,
        collisionQueryRange: 1,
        pathOptimizationRange: 0,
        separationWeight: 0,
        updateFlags: 0,
      })
      this.others.set(body, { agent, last: _p.clone(), bottom: extent.bottom })
    }
    for (const [body, o] of this.others) {
      if (seen.has(body)) continue
      crowd.removeAgent(o.agent)
      this.others.delete(body)
    }
  }

  // --- queries --------------------------------------------------------------------------------

  /** Nearest point on the navmesh within `reach` m (sideways; 2x up and down), or null. */
  closest(point: Vector3, reach = 2): Vector3 | null {
    if (!this.query) return null
    const r = this.query.findClosestPoint(point, { halfExtents: { x: reach, y: Math.max(2, reach * 2), z: reach } })
    return r.success && r.polyRef ? new Vector3(r.point.x, r.point.y, r.point.z) : null
  }

  /** Corner points from `from` to `to` (the last is `to`, or the nearest reachable point to it); null when there is no way. */
  path(from: Vector3, to: Vector3): { points: Vector3[]; complete: boolean } | null {
    const query = this.query
    if (!query) return null
    const ext = { halfExtents: { x: 1.5, y: 3, z: 1.5 } }
    const a = query.findNearestPoly(from, ext)
    const b = query.findNearestPoly(to, ext)
    if (!a.success || !b.success || !a.nearestRef || !b.nearestRef) return null
    const polys = query.findPath(a.nearestRef, b.nearestRef, a.nearestPoint, b.nearestPoint, { maxPathPolys: 512 })
    if (!polys.success || !polys.polys.size) {
      polys.polys.destroy()
      return null
    }
    const last = polys.polys.get(polys.polys.size - 1)
    const complete = last === b.nearestRef
    let end = b.nearestPoint
    if (!complete) {
      const c = query.closestPointOnPoly(last, b.nearestPoint)
      if (c.success) end = c.closestPoint
    }
    const straight = query.findStraightPath(a.nearestPoint, end, polys.polys, { maxStraightPathPoints: 256 })
    polys.polys.destroy()
    if (!straight.success) {
      straight.straightPath.destroy()
      straight.straightPathFlags.destroy()
      straight.straightPathRefs.destroy()
      return null
    }
    const points: Vector3[] = []
    const sp = straight.straightPath
    for (let i = 0; i < straight.straightPathCount; i++) points.push(new Vector3(sp.get(i * 3), sp.get(i * 3 + 1), sp.get(i * 3 + 2)))
    straight.straightPath.destroy()
    straight.straightPathFlags.destroy()
    straight.straightPathRefs.destroy()
    return { points, complete }
  }

  /** A random walkable point within `radius` of `around`, or null. */
  randomPoint(around: Vector3, radius: number): Vector3 | null {
    const query = this.query
    if (!query) return null
    const r = query.findRandomPointAroundCircle(around, radius, { halfExtents: { x: 1.5, y: 3, z: 1.5 } })
    return r.success && r.randomPolyRef ? new Vector3(r.randomPoint.x, r.randomPoint.y, r.randomPoint.z) : null
  }

  // --- overlay --------------------------------------------------------------------------------

  /**
   * Line segments of the navmesh (world xyz pairs, lifted a little): `edges` where it ends (walls,
   * drops, what walkers can't pass), `inner` between its polygons.
   */
  meshLines(): { edges: Float32Array; inner: Float32Array } {
    const edges: number[] = []
    const inner: number[] = []
    const navMesh = this.navMesh
    if (navMesh && this.status !== 'loading') {
      const lift = 0.06
      const max = navMesh.getMaxTiles()
      for (let t = 0; t < max; t++) {
        const tile = navMesh.getTile(t)
        const header = tile.header()
        if (!header) continue
        const polys = header.polyCount()
        for (let i = 0; i < polys; i++) {
          const poly = tile.polys(i)
          if (poly.getType() === 1) continue
          const n = poly.vertCount()
          for (let k = 0; k < n; k++) {
            const nei = poly.neis(k)
            const a = poly.verts(k) * 3
            const b = poly.verts((k + 1) % n) * 3
            // Inner edges once (from the side with the lower index).
            if (nei !== 0 && !(nei & 0x8000) && nei - 1 < i) continue
            const out = nei === 0 ? edges : inner
            out.push(tile.verts(a), tile.verts(a + 1) + lift, tile.verts(a + 2), tile.verts(b), tile.verts(b + 1) + lift, tile.verts(b + 2))
          }
        }
      }
    }
    return { edges: Float32Array.from(edges), inner: Float32Array.from(inner) }
  }

  /** Where each walker is headed: segments from it along the corners of its way. */
  pathLines(): Float32Array {
    const paths: number[] = []
    for (const m of this.members.values()) {
      if (!m.agent || Number.isNaN(m.target.x)) continue
      let x = m.agent.raw.get_npos(0)
      let y = m.agent.raw.get_npos(1) + 0.1
      let z = m.agent.raw.get_npos(2)
      for (const c of m.agent.corners()) {
        paths.push(x, y, z, c.x, c.y + 0.1, c.z)
        x = c.x
        y = c.y + 0.1
        z = c.z
      }
    }
    return Float32Array.from(paths)
  }

  // --- teardown -------------------------------------------------------------------------------

  private free(): void {
    for (const m of this.members.values()) m.agent = null
    this.others.clear()
    this.crowd?.destroy()
    this.crowd = null
    this.query?.destroy()
    this.query = null
    this.navMesh?.destroy()
    this.navMesh = null
    if (this.config) (this.config as { __destroy__?: () => void }).__destroy__?.()
    this.config = null
  }

  /** Frees everything (the scene ends). */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.free()
    this.bodies.clear()
    this.index.clear()
    this.queue.length = 0
    this.queued.clear()
    this.members.clear()
    this.walkers.clear()
    this.status = 'off'
    this.settle(false)
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  /** Bake settings, for reports (null before a bake). */
  get baked(): { radius: number; height: number; cell: number; tiles: number; ms: number; allMs: number } | null {
    const s = this.settings
    return s ? { radius: s.radius, height: s.height, cell: s.cs, tiles: s.tilesX * s.tilesZ, ms: this.bakeMs, allMs: this.bakeAllMs } : null
  }
}

/** How wide a walker is to the crowd: its body and a little, or half the spacing it keeps (up to a bit more than its body, so it still fits through doorways). */
function crowdRadius(user: CrowdUser): number {
  const r = Math.max(0.15, user.options.radius)
  const spacing = user.options.spacing ?? 0
  return Math.min(r + 0.15, Math.max(r + 0.1, spacing / 2))
}

function grow(into: Box, box: Box): void {
  into.minX = Math.min(into.minX, box.minX)
  into.minY = Math.min(into.minY, box.minY)
  into.minZ = Math.min(into.minZ, box.minZ)
  into.maxX = Math.max(into.maxX, box.maxX)
  into.maxY = Math.max(into.maxY, box.maxY)
  into.maxZ = Math.max(into.maxZ, box.maxZ)
}

function sameBox(a: Box, b: Box): boolean {
  return a.minX === b.minX && a.minY === b.minY && a.minZ === b.minZ && a.maxX === b.maxX && a.maxY === b.maxY && a.maxZ === b.maxZ
}
