/**
 * Steering for characters the game runs (Enemy, Companion): the velocity
 * to walk toward a goal (or away from something) at a speed, going straight
 * when nothing solid is in the way and following a path around walls,
 * buildings and Shapes otherwise. 2D top-down works on the XY plane (with
 * the tilemap's own path finding when the scene has one), 3D on the ground
 * (XZ), avoiding water, too-steep terrain and solid things; side view (2D
 * with gravity) only walks left and right.
 *
 * What is open is asked of physics once per cell and kept for a while,
 * shared by every agent of the game, and each agent plans again at most a
 * few times a second (spread over frames), so hundreds of enemies stay cheap.
 */
import { Vector3 } from 'three'
import type { Entity, Game } from '../api'
import { findGridPath, OpenCache, type Point } from './nav'
import { navWorldOf } from '../nav'

export interface NavAgentOptions {
  /** '2d' top-down (XY), 'side' (2D with gravity: left and right only), '3d' (XZ on the ground). */
  plane: '2d' | 'side' | '3d'
  /** Half its width (m). */
  radius: number
  /** Its height (m; 3D). */
  height: number
  /** Steepest ground it walks up (3D, radians). */
  maxSlope?: number
  /** 3D with the navmesh: how far apart (m, center to center) it keeps from other walkers as they steer around each other (default: its width plus a little). */
  spacing?: number
}

interface Tilemaps {
  findPath?: (from: Point, to: Point, options?: { radius?: number; diagonal?: boolean; maxSteps?: number }) => Point[] | null
}

const caches = new WeakMap<object, Map<string, OpenCache>>()
/** The agent asking the shared cache right now (its probe settings and height). */
let probing: NavAgent | null = null
const _from = new Vector3()
const _dir = new Vector3()
const _here = new Vector3()
const _probe = new Vector3()
const _size = new Vector3()
const LEDGE_PROBES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const

/** Does this object block walking (fixed things: walls, Shapes, tiles; not characters or triggers)? */
function blocks(e: Entity, self: Entity, ignore: Entity | null): boolean {
  if (e === self || e === ignore || e.destroyed) return false
  if (e.collider?.trigger) return false
  const kind = e.body?.kind
  return !kind || kind === 'static'
}

export class NavAgent {
  path: Point[] | null = null
  private replanIn = Math.random() * 0.5
  private goalAt = new Vector3(Infinity, Infinity, Infinity)
  private stuckFor = 0
  private lastAt = new Vector3()
  private side = 1
  private cache: OpenCache
  /** The thing it walks to or from never counts as in the way. */
  ignore: Entity | null = null

  constructor(
    private readonly game: Game,
    readonly entity: Entity,
    public options: NavAgentOptions,
  ) {
    // 3D: the scene's navmesh is baked for walkers like this one (runtime/nav); until it is ready, the grid search below steers.
    if (options.plane === '3d') navWorldOf(game)?.noteWalker(this)
    const cell = this.cell
    let map = caches.get(game)
    if (!map) caches.set(game, (map = new Map()))
    const key = `${options.plane}:${cell.toFixed(2)}:${options.height.toFixed(1)}`
    let cache = map.get(key)
    if (!cache) map.set(key, (cache = new OpenCache((x, y) => probing?.probeOpen(x, y) ?? true, cell, 3)))
    this.cache = cache
  }

  /** Grid cell size: about its width, at least 0.4 m. */
  get cell(): number {
    return Math.max(0.4, Math.min(2, this.options.radius * 2.2))
  }

  /** Is the cell at (x, y) walkable (asked of physics)? */
  probeOpen(x: number, y: number): boolean {
    const game = this.game
    const o = this.options
    const c = this.cell
    if (o.plane === '3d') {
      const terrain = game.terrain
      let ground = 0
      if (terrain) {
        ground = terrain.heightAt(x, y)
        if (terrain.isUnderwater(_probe.set(x, ground + 0.3, y))) return false
        const slope = Math.max(Math.abs(terrain.heightAt(x + c / 2, y) - terrain.heightAt(x - c / 2, y)), Math.abs(terrain.heightAt(x, y + c / 2) - terrain.heightAt(x, y - c / 2))) / c
        if (slope > Math.tan(o.maxSlope ?? 0.8)) return false
      } else {
        // From a little above head height, not higher: indoors (a captured room) a ray from far up lands on the ceiling.
        const top = this.entity.getWorldPosition(_here).y + Math.min(3, o.height * 0.5 + 0.3)
        const hit = game.physics.raycast(_from.set(x, top, y), _dir.set(0, -1, 0), 8, { exclude: this.entity })
        ground = hit ? hit.point.y : _here.y
        // The top of a ledge (a table, a wall top, a high step) is not walkable: ground half a cell away is much lower.
        // Stairs pass (each step is low), and the inside of a table top is never reached since its edges are closed.
        if (hit) {
          for (const [ox, oz] of LEDGE_PROBES) {
            const side = game.physics.raycast(_from.set(x + ox * c * 0.5, top, y + oz * c * 0.5), _dir.set(0, -1, 0), 8, { exclude: this.entity })
            if (side && ground - side.point.y > 0.45) return false
          }
        }
      }
      _probe.set(x, ground + o.height * 0.55 + 0.15, y)
      _size.set(c * 0.8, o.height * 0.6, c * 0.8)
    } else {
      _probe.set(x, y, 0)
      _size.set(c * 0.85, c * 0.85, 1)
    }
    return !game.physics.overlapBox(_probe, _size, undefined, { exclude: this.entity }).some((e) => blocks(e, this.entity, this.ignore))
  }

  /** Is the straight way from its body to `to` free of solid things? */
  clearTo(to: Vector3): boolean {
    const o = this.options
    this.entity.getWorldPosition(_here)
    _from.copy(_here)
    if (o.plane === '3d') _from.y += o.height * 0.5
    else _from.y += o.radius
    _dir.copy(to).sub(_here)
    if (o.plane === '3d') _dir.y = 0
    else _dir.z = 0
    const d = _dir.length()
    if (d < 1e-3) return true
    _dir.divideScalar(d)
    // Two rays at its sides, so it fits through.
    const side = o.plane === '3d' ? new Vector3(-_dir.z, 0, _dir.x) : new Vector3(-_dir.y, _dir.x, 0)
    for (const s of [-0.8, 0.8]) {
      const start = _probe.copy(_from).addScaledVector(side, o.radius * s)
      const hit = this.game.physics.raycast(start, _dir, d, { exclude: this.entity })
      if (hit && blocks(hit.entity, this.entity, this.ignore)) return false
    }
    return true
  }

  /** The velocity (world m/s) to walk toward `goal` now; zero once within `stop` meters. */
  toward(goal: Vector3, speed: number, dt: number, out: Vector3, stop = 0.15): Vector3 {
    const o = this.options
    this.entity.getWorldPosition(_here)
    const dx = goal.x - _here.x
    const dy = o.plane === '3d' ? goal.z - _here.z : goal.y - _here.y
    const dist = o.plane === 'side' ? Math.abs(dx) : Math.hypot(dx, dy)
    if (dist <= stop) {
      this.path = null
      return out.set(0, 0, 0)
    }
    if (o.plane === 'side') return out.set(Math.sign(dx) * speed, 0, 0)
    // 3D with the navmesh baked: the crowd steers (around walls and each other).
    if (o.plane === '3d' && this.crowdToward(goal, speed, dt, out)) return out

    // Stuck against something (another enemy, a corner): plan again and step aside a moment.
    const moved = _here.distanceTo(this.lastAt)
    this.lastAt.copy(_here)
    if (moved < speed * dt * 0.25 && speed > 0.1) this.stuckFor += dt
    else this.stuckFor = Math.max(0, this.stuckFor - dt * 2)

    let tx = goal.x
    let ty = o.plane === '3d' ? goal.z : goal.y
    this.replanIn -= dt
    const goalMoved = Math.hypot(goal.x - this.goalAt.x, (o.plane === '3d' ? goal.z - this.goalAt.z : goal.y - this.goalAt.y)) > this.cell
    // Physics answers questions about the level only once it has stepped (the first frame's walls are missing).
    if (this.replanIn <= 0 && this.game.time.frame > 1) {
      this.replanIn = 0.45 + Math.random() * 0.3
      if (this.clearTo(goal)) this.path = null
      else if (goalMoved || !this.path || this.stuckFor > 0.4) this.plan(goal)
      this.goalAt.copy(goal)
    }
    const path = this.path
    if (path && path.length) {
      const cell = this.cell
      const here = { x: _here.x, y: o.plane === '3d' ? _here.z : _here.y }
      while (path.length > 1 && Math.hypot(path[0]!.x - here.x, path[0]!.y - here.y) < cell * 0.45) path.shift()
      tx = path[0]!.x
      ty = path[0]!.y
    }
    let vx = tx - _here.x
    let vy = ty - (o.plane === '3d' ? _here.z : _here.y)
    const l = Math.hypot(vx, vy) || 1
    vx /= l
    vy /= l
    if (this.stuckFor > 0.6) {
      // Slide sideways for a moment to get round whatever holds it.
      const sx = -vy * this.side
      const sy = vx * this.side
      vx = vx * 0.3 + sx * 0.95
      vy = vy * 0.3 + sy * 0.95
      if (this.stuckFor > 1.4) {
        this.side = -this.side
        this.stuckFor = 0.5
      }
    }
    const slow = Math.min(1, dist / 0.6)
    return o.plane === '3d' ? out.set(vx * speed * slow, 0, vy * speed * slow) : out.set(vx * speed * slow, vy * speed * slow, 0)
  }

  /** The velocity to get away from `from`, sliding along walls. */
  away(from: Vector3, speed: number, out: Vector3): Vector3 {
    const o = this.options
    this.entity.getWorldPosition(_here)
    const dx = _here.x - from.x
    const dy = o.plane === '3d' ? _here.z - from.z : _here.y - from.y
    if (o.plane === 'side') return out.set((dx >= 0 ? 1 : -1) * speed, 0, 0)
    const l = Math.hypot(dx, dy) || 1
    if (o.plane === '3d') {
      // With the navmesh: toward a walkable spot a few meters away, so it doesn't run into a wall.
      const world = navWorldOf(this.game, false)
      const m = world?.member(this)
      if (world && m?.agent && !m.offMesh) {
        const spot = world.closest(_probe.set(_here.x + (dx / l) * 4, _here.y + m.bottom, _here.z + (dy / l) * 4), 3)
        if (spot && spot.distanceToSquared(_here.setY(_here.y + m.bottom)) > 0.25 && world.steer(m, spot, speed)) return out.copy(m.velocity)
      }
    }
    return o.plane === '3d' ? out.set((dx / l) * speed, 0, (dy / l) * speed) : out.set((dx / l) * speed, (dy / l) * speed, 0)
  }

  /**
   * 3D with the navmesh ready: the crowd's velocity toward `goal` (round walls and other walkers) into `out`;
   * false while there is none (walk your own way then). `toward` uses it by itself.
   */
  steer(goal: Vector3, speed: number, dt: number, out: Vector3): boolean {
    return this.options.plane === '3d' && this.crowdToward(goal, speed, dt, out)
  }

  /** 3D with the navmesh ready: the crowd's velocity toward `goal` (false: the grid search steers instead). */
  private crowdToward(goal: Vector3, speed: number, dt: number, out: Vector3): boolean {
    const world = navWorldOf(this.game, false)
    const m = world?.member(this)
    if (!world || !m || !world.steer(m, goal, speed)) return false
    const v = m.velocity
    let vx = v.x
    let vz = v.z
    const want = Math.hypot(vx, vz)
    // Held back by something the navmesh doesn't know (a crate, a jam of bodies) while the crowd wants it moving: step aside a moment.
    this.entity.getWorldPosition(_here)
    const moved = Math.hypot(_here.x - this.lastAt.x, _here.z - this.lastAt.z)
    this.lastAt.copy(_here)
    if (want > Math.max(0.5, speed * 0.4) && moved < want * dt * 0.2) this.stuckFor += dt
    else this.stuckFor = Math.max(0, this.stuckFor - dt * 2)
    if (this.stuckFor > 0.8 && want > 0) {
      const sx = (-vz / want) * this.side
      const sz = (vx / want) * this.side
      vx = vx * 0.3 + sx * want
      vz = vz * 0.3 + sz * want
      if (this.stuckFor > 1.6) {
        this.side = -this.side
        this.stuckFor = 0.6
      }
    }
    this.path = world.corners(m)
    out.set(vx, 0, vz)
    return true
  }

  private plan(goal: Vector3): void {
    const o = this.options
    this.entity.getWorldPosition(_here)
    const from = { x: _here.x, y: o.plane === '3d' ? _here.z : _here.y }
    const to = { x: goal.x, y: o.plane === '3d' ? goal.z : goal.y }
    const tilemap = (this.game as unknown as { tilemap?: Tilemaps }).tilemap
    if (o.plane === '2d' && typeof tilemap?.findPath === 'function') {
      try {
        const path = tilemap.findPath(from, to, { radius: o.radius, diagonal: true })
        if (path) {
          this.path = path.slice()
          return
        }
      } catch {
        // fall back to our own search
      }
    }
    const now = this.game.time.elapsed
    probing = this
    try {
      this.path = findGridPath(from, to, { cell: this.cell, open: (x, y) => this.cache.open(x, y, now), maxSteps: 1500, margin: 6 })
    } finally {
      probing = null
    }
  }
}
