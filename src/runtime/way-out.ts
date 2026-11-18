/**
 * "Can the player leave the playable area?" (3D): a walk over the ground
 * from the player's start, on a grid of cells, through every gap a body as
 * wide as the player fits through and over every wall its jump clears, until
 * it reaches a place with nothing below (or finds none). The placement lint
 * (runtime/placement.ts) runs it on the game's own colliders when Claude
 * plays the game; the editor (renderer/src/viewport/way-out) runs it on the
 * scene's colliders after a hand edit, in a worker, to tell the user when the
 * edit opened a way out.
 *
 * Gaps narrower than a cell: when a step is stopped by a wall, the walk tries
 * the same step from points beside the cell (a tenth of a cell apart, up to
 * most of a cell either way), as a player sliding along the wall would, so an
 * opening only a little wider than the player is found wherever it lies on
 * the grid. The probe is a ball of the player's own radius (its collider's,
 * measured around its own middle).
 *
 * Pure apart from the queries: `rapierQueries` answers them from a Rapier
 * world (the game's, or one the editor builds).
 */
import RAPIER from '@dimforge/rapier3d-compat'

/** What a query met: the object (the one told about: a copy's whole object, not its part) and its top. */
export interface WayBody {
  id: string
  name: string
  /** Highest point of what was met (world y), NaN when unknown. */
  top: number
  /** Part of a terrain (its slopes are walked, not jumped). */
  terrain: boolean
}

export interface WayHit {
  body: WayBody
  /** How far the probe moved before it touched (m). */
  distance: number
}

export interface WayQueries {
  /** Ground under (x, z) from height `top` down: its height (NaN: `top` is inside something solid; null: nothing below) and what it is. */
  ground(x: number, z: number, top: number): { y: number | null; body: WayBody | null }
  /** What a body-wide ball meets moving `length` from (x, y, z) along (dx, dz), if anything. */
  blocked(x: number, y: number, z: number, dx: number, dz: number, length: number): WayHit | null
  /** Whether a body-wide ball at (x, y, z) is clear of everything but terrain. */
  fits(x: number, y: number, z: number): boolean
}

export interface WayMover {
  /** How high above its ground the jump gets the feet onto (m). */
  clears: number
  /** The highest step it walks up (m). */
  step: number
}

/** A way out: the first place with nothing below, and the last ground before it. */
export interface WayExit {
  edge: [number, number, number]
  from: [number, number, number]
  /** The step's direction (one of the four grid directions). */
  dir: [number, number]
  /** The last thing jumped over or onto on the way (the wall it leaves over), null when it walks out (a gap, an open edge). */
  over: { id: string; name: string; height: number } | null
}

/** A wall that stopped the walk (taller than the jump), and where from. */
export interface WayHold {
  body: WayBody
  x: number
  z: number
  /** The ground there. */
  g: number
  dx: number
  dz: number
}

export interface WayWalk {
  /** open: it found a way out; closed: it went everywhere it can and found none; too big: too much to walk at any cell size. */
  state: 'open' | 'closed' | 'too big'
  /** The ways out found (the first only, unless asked for all). */
  exits: WayExit[]
  /** Cell size (m) of the walk that answered. */
  size: number
  /** Walls that held it in (the jumping walk's), at most a few thousand. */
  holds: WayHold[]
  /** The places it stood (cell middles and their ground). */
  cells: { x: number; z: number; g: number }[]
  /** Whether (x, z) is in a cell it stood in. */
  visited(x: number, z: number): boolean
}

/** Cells visited at one cell size before trying a coarser one. */
export const WALK_CELLS = 3000
export const WALK_SIZES = [0.5, 1, 2, 4, 8]
/** Ways out kept when all are asked for. */
const MAX_EXITS = 64
const MAX_HOLDS = 4000

/** Height (m) above the ground at which `fits` is asked (clear of the ground and of low kerbs it steps over). */
const FIT_LIFT = 0.6

const STEPS: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]

interface Cell {
  i: number
  j: number
  x: number
  z: number
  g: number
  over: WayExit['over']
}

type Step = { cell: Cell } | { exit: WayExit } | null

/**
 * The walk from `start` (its ground `ground0`). Walking first (steps, slopes, gaps); when that is
 * closed, again jumping over every wall the jump clears. `all`: every way out of both walks (the
 * editor compares them before and after an edit), else the first.
 */
export function walkWayOut(
  start: { x: number; z: number },
  ground0: number,
  mover: WayMover,
  q: WayQueries,
  options: { all?: boolean; maxCells?: number; sizes?: readonly number[] } = {},
): WayWalk {
  const { clears, step } = mover
  const maxCells = options.maxCells ?? WALK_CELLS

  const walk = (size: number, jumps: boolean): WayWalk => {
    const seen = new Map<string, Cell>()
    const exitKeys = new Set<string>()
    const exits: WayExit[] = []
    const holds: WayHold[] = []
    const first: Cell = { i: 0, j: 0, x: start.x, z: start.z, g: ground0, over: null }
    seen.set('0,0', first)
    const queue: Cell[] = [first]
    // Beside the cell: a tenth of a cell apart, up to most of a cell either way (to a gap between two cells' middles).
    const lateral = Array.from({ length: 18 }, (_, k) => (k % 2 ? -1 : 1) * Math.ceil((k + 1) / 2) * (size / 10))

    /** The step from `cell` along (di, dj), from its middle or, past a wall, from beside it. */
    const stepFrom = (cell: Cell, di: number, dj: number): Step => {
      const px = -dj
      const pz = di
      let wall = false
      let sideStopped = { pos: false, neg: false }
      for (const off of [0, ...lateral]) {
        if (off !== 0 && !wall) break
        if (off > 0 ? sideStopped.pos : off < 0 ? sideStopped.neg : false) continue
        let ax = cell.x
        let az = cell.z
        let ag = cell.g
        if (off !== 0) {
          // Sliding along the wall to beside the cell: free, on about the same ground.
          const sign = Math.sign(off)
          if (q.blocked(cell.x, cell.g + 0.5, cell.z, px * sign, pz * sign, Math.abs(off))) {
            sideStopped = sign > 0 ? { ...sideStopped, pos: true } : { ...sideStopped, neg: true }
            continue
          }
          ax += px * off
          az += pz * off
          const g = q.ground(ax, az, cell.g + step + 0.3).y
          if (g === null || Number.isNaN(g) || Math.abs(g - cell.g) > step + 0.05) continue
          ag = g
        }
        // A wall taller than the jump stops it (tested above the jump's reach).
        const high = q.blocked(ax, ag + clears + 0.35, az, di, dj, size)
        if (high) {
          if (off === 0) {
            if (holds.length < MAX_HOLDS) holds.push({ body: high.body, x: ax, z: az, g: ag, dx: di, dz: dj })
            wall = !high.body.terrain
          }
          continue
        }
        // Walking only: a low wall (not the slope of a terrain) stops it too.
        const low = q.blocked(ax, ag + 0.5, az, di, dj, size)
        const lowWall = low && !low.body.terrain ? low.body : null
        if (!jumps && lowWall) {
          if (off === 0) wall = true
          continue
        }
        const bx = ax + di * size
        const bz = az + dj * size
        const under = q.ground(bx, bz, ag + clears + 0.3)
        let over = cell.over
        if (lowWall && Number.isFinite(lowWall.top)) over = { id: lowWall.id, name: lowWall.name, height: lowWall.top - ag }
        if (under.y === null) {
          // Nothing below the probe, or ground rising above where it starts (a terrain is solid only from above): look from high up.
          if (q.ground(bx, bz, ag + 2000).y !== null) {
            if (off === 0) wall = true
            continue
          }
          return { exit: { edge: [bx, ag, bz], from: [ax, ag, az], dir: [di, dj], over } }
        }
        if (Number.isNaN(under.y) || under.y > ag + clears) {
          if (off === 0) wall = true
          continue
        }
        // Room for the body there (not a slot by a wall narrower than the player).
        if (!q.fits(bx, under.y + FIT_LIFT, bz)) {
          if (off === 0) wall = true
          continue
        }
        // Up onto something that is not ground to walk on (a wall's top): only by jumping.
        const climb = under.y - ag
        if (climb > step + 0.1 && !under.body?.terrain) {
          if (!jumps) {
            if (off === 0) wall = true
            continue
          }
          if (under.body) over = { id: under.body.id, name: under.body.name, height: climb }
        }
        return { cell: { i: cell.i + di, j: cell.j + dj, x: bx, z: bz, g: under.y, over } }
      }
      return null
    }

    const buckets = new Map<string, Cell[]>()
    const add = (c: Cell) => {
      const key = `${Math.floor(c.x / size)},${Math.floor(c.z / size)}`
      const list = buckets.get(key)
      if (list) list.push(c)
      else buckets.set(key, [c])
    }
    add(first)
    const result = (state: WayWalk['state']): WayWalk => ({
      state,
      exits,
      size,
      holds,
      cells: [...seen.values()].map((c) => ({ x: c.x, z: c.z, g: c.g })),
      visited: (x, z) => {
        // By where the cells are (a cell stepped from beside a wall is off its grid point).
        const bx = Math.floor(x / size)
        const bz = Math.floor(z / size)
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          for (const c of buckets.get(`${bx + i},${bz + j}`) ?? []) if (Math.hypot(c.x - x, c.z - z) <= size * 0.75) return true
        }
        return false
      },
    })
    let head = 0
    while (head < queue.length) {
      if (seen.size > maxCells) return result('too big')
      const cell = queue[head++]!
      for (const [di, dj] of STEPS) {
        const key = `${cell.i + di},${cell.j + dj}`
        if (seen.has(key) || exitKeys.has(key)) continue
        const next = stepFrom(cell, di, dj)
        if (!next) continue
        if ('exit' in next) {
          exitKeys.add(key)
          exits.push(next.exit)
          if (!options.all || exits.length >= MAX_EXITS) return result('open')
          continue
        }
        seen.set(key, next.cell)
        add(next.cell)
        queue.push(next.cell)
      }
    }
    return result(exits.length ? 'open' : 'closed')
  }

  let last: WayWalk | null = null
  for (const size of options.sizes ?? WALK_SIZES) {
    const walking = walk(size, false)
    last = walking
    if (walking.state === 'too big') continue
    if (walking.state === 'open' && !options.all) return walking
    const jumping = walk(size, true)
    if (jumping.state === 'too big') return walking
    if (!options.all) return jumping
    // Both walks' ways out (a jumped one counts only where walking found none near it).
    const exits = [...walking.exits]
    for (const e of jumping.exits) if (!exits.some((w) => Math.hypot(w.edge[0] - e.edge[0], w.edge[2] - e.edge[2]) < size * 1.5)) exits.push(e)
    return { ...jumping, state: exits.length ? 'open' : 'closed', exits }
  }
  return last ? { ...last, state: 'too big' } : { state: 'too big', exits: [], size: 0, holds: [], cells: [], visited: () => false }
}

// --- the player ------------------------------------------------------------------------------------

/** The 3D player characters whose jump the walk uses. */
export const PLAYERS_3D = ['ThirdPersonCharacter', 'FirstPersonCharacter'] as const

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/**
 * The player's jump and step from its behavior's settings. Measured on the kit hero (jump 1.2 m, step
 * 0.35 m, capsule on its axis): one running jump gets it onto a 1.5 m wall and not a 1.55 m one, and
 * from a 1.5 m crate onto a 3 m wall but not a 3.2 m one, so the jump reaches jump height plus step.
 * A jump from a crate seldom has the run-up for full sprint: `speed` is 0.85 of it (measured: from
 * a 1.5 m crate onto a 3 m wall 2.9 m away, not 3.2 m).
 */
export function wayMover(behavior: (typeof PLAYERS_3D)[number], params: Record<string, unknown>): WayMover & { jumpHeight: number; gravity: number; speed: number } {
  const third = behavior === 'ThirdPersonCharacter'
  const jumpHeight = num(params.jumpHeight, third ? 1.2 : 1)
  const step = third ? num(params.stepHeight, 0.35) : 0.35
  return {
    clears: jumpHeight + step,
    step,
    jumpHeight,
    gravity: num(params.gravity, 22),
    speed: 0.85 * Math.max(num(third ? params.runSpeed : params.walkSpeed, third ? 5 : 4), num(params.sprintSpeed, third ? 8 : 7)),
  }
}

/** Radius (m) of a collider shape around its own middle, for the walk's probe (a box: half its narrower side). */
export function shapeRadius(shape: RAPIER.Shape | null | undefined): number {
  const s = shape as { radius?: number; halfExtents?: { x: number; z: number }; borderRadius?: number } | null | undefined
  let r = 0.3
  if (s && typeof s.radius === 'number') r = s.radius
  else if (s?.halfExtents) r = Math.min(s.halfExtents.x, s.halfExtents.z) + (s.borderRadius ?? 0)
  return Math.min(1.5, Math.max(0.1, r))
}

// --- Rapier ----------------------------------------------------------------------------------------

const STILL = { x: 0, y: 0, z: 0, w: 1 }

/** The walk's queries on a Rapier world: `bodyOf` says what a collider is, null for what the walk ignores (characters, things pushed around). */
export function rapierQueries(world: RAPIER.World, radius: number, bodyOf: (collider: RAPIER.Collider) => WayBody | null): WayQueries {
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  const ball = new RAPIER.Ball(radius)
  const keep = (collider: RAPIER.Collider) => bodyOf(collider) !== null
  const solid = (collider: RAPIER.Collider) => {
    const body = bodyOf(collider)
    return !!body && !body.terrain
  }
  const SENSORS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
  return {
    ground(x, z, top) {
      ray.origin = { x, y: top, z }
      const hit = world.castRay(ray, 100_000, true, SENSORS, undefined, undefined, undefined, keep)
      if (!hit) return { y: null, body: null }
      const body = bodyOf(hit.collider)
      return { y: hit.timeOfImpact < 1e-4 ? Number.NaN : top - hit.timeOfImpact, body }
    },
    blocked(x, y, z, dx, dz, length) {
      const hit = world.castShape({ x, y, z }, STILL, { x: dx, y: 0, z: dz }, ball, 0, length, true, SENSORS, undefined, undefined, undefined, keep)
      const body = hit ? bodyOf(hit.collider) : null
      return hit && body ? { body, distance: hit.time_of_impact } : null
    },
    fits(x, y, z) {
      return !world.intersectionWithShape({ x, y: y + radius, z }, STILL, ball, SENSORS, undefined, undefined, undefined, solid)
    },
  }
}

/** Walls near a way out (the ones it slips between), nearest first, from a body-wide ball moved out from where it left. */
export function wallsNear(q: WayQueries, exit: WayExit, reach = 1.5): WayBody[] {
  const [x, g, z] = exit.from
  const found = new Map<string, { body: WayBody; d: number }>()
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    const hit = q.blocked(x, g + 0.5, z, Math.cos(a), Math.sin(a), reach)
    if (!hit || hit.body.terrain) continue
    const known = found.get(hit.body.id)
    if (!known || hit.distance < known.d) found.set(hit.body.id, { body: hit.body, d: hit.distance })
  }
  return [...found.values()].sort((a, b) => a.d - b.d).map((f) => f.body)
}

/** World box of a Rapier collider's own shape (rotated shapes, meshes, colliders with nothing drawn), or null for a heightfield. */
export function colliderBox(collider: RAPIER.Collider): { min: [number, number, number]; max: [number, number, number] } | null {
  const shape = collider.shape as unknown as { halfExtents?: { x: number; y: number; z: number }; borderRadius?: number; radius?: number; halfHeight?: number; vertices?: Float32Array }
  const t = collider.translation()
  const r = collider.rotation()
  const points: [number, number, number][] = []
  const round = shape.borderRadius ?? 0
  if (shape.halfExtents) {
    const { x, y, z } = shape.halfExtents
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push([sx * (x + round), sy * (y + round), sz * (z + round)])
  } else if (shape.vertices && shape.vertices.length >= 3) {
    // Mesh and hull vertices are already in the collider's frame.
    for (let i = 0; i + 2 < shape.vertices.length; i += 3) points.push([shape.vertices[i]!, shape.vertices[i + 1]!, shape.vertices[i + 2]!])
  } else if (typeof shape.radius === 'number') {
    const h = (shape.halfHeight ?? 0) + (shape.halfHeight !== undefined && collider.shapeType() === RAPIER.ShapeType.Capsule ? shape.radius : 0)
    const rad = shape.radius
    const hy = shape.halfHeight === undefined ? rad : h
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push([sx * rad, sy * hy, sz * rad])
  } else return null
  // Rotate by the collider's quaternion and move to its place.
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const [px, py, pz] of points) {
    const ix = r.w * px + r.y * pz - r.z * py
    const iy = r.w * py + r.z * px - r.x * pz
    const iz = r.w * pz + r.x * py - r.y * px
    const iw = -r.x * px - r.y * py - r.z * pz
    const wx = ix * r.w + iw * -r.x + iy * -r.z - iz * -r.y + t.x
    const wy = iy * r.w + iw * -r.y + iz * -r.x - ix * -r.z + t.y
    const wz = iz * r.w + iw * -r.z + ix * -r.y - iy * -r.x + t.z
    min[0] = Math.min(min[0], wx); min[1] = Math.min(min[1], wy); min[2] = Math.min(min[2], wz)
    max[0] = Math.max(max[0], wx); max[1] = Math.max(max[1], wy); max[2] = Math.max(max[2], wz)
  }
  return { min, max }
}
