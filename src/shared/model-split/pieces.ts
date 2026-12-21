/**
 * Finds the separate things inside one mesh (pure, unit tested): a level
 * built as a single joined mesh still holds crates, towers and rocks that do
 * not touch each other. Used to split such a model into objects a person can
 * grab (split-glb.ts) and to notice that a level is one piece
 * (runtime/edit/reach).
 *
 * Works on the shape alone, so it never depends on names or materials:
 *   1. triangles that share corners (by place, not by index) form a shell
 *   2. shells as wide as the model (the ground, a floor, a sky) stay on their
 *      own, and flat things lying on the ground (tiles, markings) go with it
 *   3. the other shells that touch each other are one thing (a crate and its
 *      planks); what stands apart is another
 */

export interface LoosePiece {
  /** Indices of its triangles (triangle t uses indices 3t, 3t + 1, 3t + 2). */
  triangles: number[]
  min: [number, number, number]
  max: [number, number, number]
  /** The ground or a floor: as wide as a good part of the model, and flat. */
  ground: boolean
  /** Pieces with the same number look the same (14 crates). */
  alike: number
}

export interface LooseOptions {
  /** Most pieces made; the smallest beyond that join their nearest neighbour. Default 200. */
  limit?: number
  /** Points looked at (default 150,000). Fewer is faster and joins things that stand closer together. */
  samples?: number
}

/** A shell covering at least this share of the model's footprint stays on its own. */
const WIDE = 0.25
/** Things closer than this share of the model's diagonal touch. */
const TOUCH = 0.0012
/** Thinner than this share of the model's diagonal: a tile or a marking. */
const THIN = 0.006
const SAMPLES = 150_000

class Sets {
  readonly parent: Int32Array
  constructor(n: number) {
    this.parent = new Int32Array(n)
    for (let i = 0; i < n; i++) this.parent[i] = i
  }
  find(i: number): number {
    const p = this.parent
    while (p[i] !== i) {
      p[i] = p[p[i]!]!
      i = p[i]!
    }
    return i
  }
  join(a: number, b: number): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
}

interface Shell {
  triangles: number[]
  min: [number, number, number]
  max: [number, number, number]
}

const size = (s: Shell, axis: 0 | 1 | 2) => s.max[axis] - s.min[axis]
const footprint = (s: Shell) => size(s, 0) * size(s, 2)

/** Triangles joined where they share a corner, with their boxes. */
function shellsOf(positions: ArrayLike<number>, indices: ArrayLike<number>, tolerance: number): Shell[] {
  const count = Math.floor(positions.length / 3)
  const sets = new Sets(count)
  const at = new Map<string, number>()
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(positions[i * 3]! / tolerance)},${Math.round(positions[i * 3 + 1]! / tolerance)},${Math.round(positions[i * 3 + 2]! / tolerance)}`
    const first = at.get(key)
    if (first === undefined) at.set(key, i)
    else sets.join(first, i)
  }
  for (let i = 0; i + 2 < indices.length; i += 3) {
    sets.join(indices[i]!, indices[i + 1]!)
    sets.join(indices[i]!, indices[i + 2]!)
  }
  const shells = new Map<number, Shell>()
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const root = sets.find(indices[i]!)
    let shell = shells.get(root)
    if (!shell) shells.set(root, (shell = { triangles: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }))
    shell.triangles.push(i / 3)
    for (let k = 0; k < 3; k++) {
      const v = indices[i + k]! * 3
      for (let a = 0; a < 3; a++) {
        const value = positions[v + a]!
        if (value < shell.min[a]!) shell.min[a] = value
        if (value > shell.max[a]!) shell.max[a] = value
      }
    }
  }
  return [...shells.values()]
}

/** Joins shells whose surfaces come within `reach` of each other (points on the surface, in a grid). */
function joinTouching(shells: readonly Shell[], positions: ArrayLike<number>, indices: ArrayLike<number>, reach: number, origin: readonly number[], samples: number): Sets {
  const sets = new Sets(shells.length)
  if (shells.length < 2) return sets
  const p = (t: number, corner: number, axis: number) => positions[indices[t * 3 + corner]! * 3 + axis]!
  // Only triangles near another shell's box can touch it.
  const near: { shell: number; triangles: number[] }[] = []
  shells.forEach((shell, i) => {
    const others = shells.filter((o, k) => k !== i && gap(shell, o) <= reach)
    if (!others.length) return
    const triangles = shell.triangles.filter((t) => {
      const box: Shell = { triangles: [], min: [0, 0, 0], max: [0, 0, 0] }
      for (const a of [0, 1, 2] as const) {
        box.min[a] = Math.min(p(t, 0, a), p(t, 1, a), p(t, 2, a))
        box.max[a] = Math.max(p(t, 0, a), p(t, 1, a), p(t, 2, a))
      }
      return others.some((o) => gap(box, o) <= reach)
    })
    if (triangles.length) near.push({ shell: i, triangles })
  })
  // Few enough points: a coarser grid for a model with a very large surface.
  let area = 0
  for (const { triangles } of near) {
    for (const t of triangles) {
      const ux = p(t, 1, 0) - p(t, 0, 0), uy = p(t, 1, 1) - p(t, 0, 1), uz = p(t, 1, 2) - p(t, 0, 2)
      const vx = p(t, 2, 0) - p(t, 0, 0), vy = p(t, 2, 1) - p(t, 0, 1), vz = p(t, 2, 2) - p(t, 0, 2)
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    }
  }
  const cell = Math.max(reach, Math.sqrt(area / samples))
  const SPAN = 131072
  const each = (visit: (shell: number, x: number, y: number, z: number) => void) => {
    for (const { shell: s, triangles } of near) {
      for (const t of triangles) {
        const longest = Math.max(
          Math.hypot(p(t, 1, 0) - p(t, 0, 0), p(t, 1, 1) - p(t, 0, 1), p(t, 1, 2) - p(t, 0, 2)),
          Math.hypot(p(t, 2, 0) - p(t, 0, 0), p(t, 2, 1) - p(t, 0, 1), p(t, 2, 2) - p(t, 0, 2)),
          Math.hypot(p(t, 2, 0) - p(t, 1, 0), p(t, 2, 1) - p(t, 1, 1), p(t, 2, 2) - p(t, 1, 2)),
        )
        const steps = Math.min(2000, Math.max(1, Math.ceil(longest / cell)))
        for (let i = 0; i <= steps; i++) {
          for (let j = 0; j <= steps - i; j++) {
            const a = i / steps
            const b = j / steps
            const c = 1 - a - b
            visit(
              s,
              (p(t, 0, 0) * c + p(t, 1, 0) * a + p(t, 2, 0) * b - origin[0]!) / cell + 1,
              (p(t, 0, 1) * c + p(t, 1, 1) * a + p(t, 2, 1) * b - origin[1]!) / cell + 1,
              (p(t, 0, 2) * c + p(t, 1, 2) * a + p(t, 2, 2) * b - origin[2]!) / cell + 1,
            )
          }
        }
      }
    }
  }
  // Two grids, the second moved by half a cell: surfaces either side of one grid's edge share a cell of the other.
  const grids = [new Map<number, number>(), new Map<number, number>()]
  const lastKey = [-1, -1]
  let lastShell = -1
  each((s, x, y, z) => {
    for (let g = 0; g < 2; g++) {
      const o = g / 2
      const key = (Math.floor(x + o) * SPAN + Math.floor(y + o)) * SPAN + Math.floor(z + o)
      if (s === lastShell && key === lastKey[g]) continue
      lastKey[g] = key
      const grid = grids[g]!
      const other = grid.get(key)
      if (other === undefined) grid.set(key, s)
      else if (other !== s) sets.join(other, s)
    }
    lastShell = s
  })
  return sets
}

function gap(a: Shell, b: Shell): number {
  const x = Math.max(0, a.min[0] - b.max[0], b.min[0] - a.max[0])
  const y = Math.max(0, a.min[1] - b.max[1], b.min[1] - a.max[1])
  const z = Math.max(0, a.min[2] - b.max[2], b.min[2] - a.max[2])
  return Math.sqrt(x * x + y * y + z * z)
}

function absorb(into: Shell, other: Shell): void {
  for (const t of other.triangles) into.triangles.push(t)
  for (const k of [0, 1, 2] as const) {
    into.min[k] = Math.min(into.min[k], other.min[k])
    into.max[k] = Math.max(into.max[k], other.max[k])
  }
}

/** Shells that touch, together. */
function groupsOf(shells: readonly Shell[], positions: ArrayLike<number>, indices: ArrayLike<number>, reach: number, origin: readonly number[], samples: number): Shell[][] {
  const sets = joinTouching(shells, positions, indices, reach, origin, samples)
  const groups = new Map<number, Shell[]>()
  shells.forEach((s, i) => {
    const root = sets.find(i)
    const group = groups.get(root)
    if (group) group.push(s)
    else groups.set(root, [s])
  })
  return [...groups.values()]
}

/** The widest flat shell under a group, when it covers most of it. */
function floorOf(group: readonly Shell[]): Shell | null {
  const box: Shell = { triangles: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  for (const s of group) absorb(box, { ...s, triangles: [] })
  let best: Shell | null = null
  for (const s of group) if (size(s, 1) <= 0.1 * Math.min(size(s, 0), size(s, 2)) && footprint(s) >= footprint(box) * 0.5 && (!best || footprint(s) > footprint(best))) best = s
  return best
}

/** The separate things in a triangle mesh (Y up), the ground first, then by size. */
export function loosePieces(positions: ArrayLike<number>, indices: ArrayLike<number>, options: LooseOptions = {}): LoosePiece[] {
  if (indices.length < 3) return []
  const samples = options.samples ?? SAMPLES
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < indices.length; i++) {
    for (let a = 0; a < 3; a++) {
      const value = positions[indices[i]! * 3 + a]!
      if (value < min[a]!) min[a] = value
      if (value > max[a]!) max[a] = value
    }
  }
  const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
  if (!(diagonal > 0) || !Number.isFinite(diagonal)) return []
  const shells = shellsOf(positions, indices, diagonal * 1e-5)
  const whole = (max[0] - min[0]) * (max[2] - min[2])
  const wide = shells.filter((s) => footprint(s) >= whole * WIDE)
  // A slab, a floor or gentle hills, never a dome or a shell of walls; and under things: a table's top or a
  // roof belongs to what holds it up.
  const under = (s: Shell) => {
    const rest = shells.filter((o) => o !== s && !wide.includes(o))
    return rest.filter((o) => o.min[1] < s.min[1] - diagonal * THIN).length <= rest.length / 2
  }
  const flat = wide.filter((s) => size(s, 1) <= 0.35 * Math.min(size(s, 0), size(s, 2)) && under(s))
  const walls = wide.filter((s) => size(s, 1) > 0.35 * Math.min(size(s, 0), size(s, 2)))
  const others = shells.filter((s) => !flat.includes(s) && !walls.includes(s))
  const thin = diagonal * THIN
  const grounds: Shell[] = []
  for (const s of flat) {
    const same = grounds.find((g) => gap(g, s) <= thin)
    if (same) absorb(same, s)
    else grounds.push({ triangles: [...s.triangles], min: [...s.min], max: [...s.max] })
  }
  const lieOnGround = (list: readonly Shell[]) =>
    list.filter((s) => {
      const lies = size(s, 1) <= thin && Math.max(size(s, 0), size(s, 2)) >= size(s, 1) * 3
      const ground = lies ? grounds.find((g) => gap(g, s) <= thin / 2 && s.min[1] >= g.min[1] - thin) : undefined
      if (ground) for (const t of s.triangles) ground.triangles.push(t)
      return !ground
    })
  const things: Shell[] = []
  // A floor inside a wider world (a yard with mountains around it) holds everything on it together: when
  // several things stand apart once a flat shell under them is lifted out, that shell is ground too.
  const work: { shells: Shell[]; floors: number }[] = [{ shells: lieOnGround(others), floors: 0 }]
  while (work.length) {
    const { shells: list, floors } = work.pop()!
    for (const group of groupsOf(list, positions, indices, diagonal * TOUCH, min, samples)) {
      const floor = group.length > 3 && floors < 6 ? floorOf(group) : null
      if (floor) {
        const above = group.filter((s) => s !== floor && !(size(s, 1) <= thin && gap(floor, s) <= thin / 2))
        const parts = groupsOf(above, positions, indices, diagonal * TOUCH, min, samples)
        if (parts.length >= 4 && parts.filter((g) => Math.min(...g.map((s) => s.min[1])) >= floor.min[1] - thin).length >= parts.length * 0.8) {
          grounds.push({ triangles: [...floor.triangles], min: [...floor.min], max: [...floor.max] })
          work.push({ shells: lieOnGround(group.filter((s) => s !== floor)), floors: floors + 1 })
          continue
        }
      }
      const thing: Shell = { triangles: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
      for (const s of group) absorb(thing, s)
      things.push(thing)
    }
  }
  const rest = [...things, ...walls]
  const volume = (s: Shell) => size(s, 0) * size(s, 1) * size(s, 2) + diagonal * 1e-6 * footprint(s)
  rest.sort((a, b) => volume(b) - volume(a))
  const limit = Math.max(1, (options.limit ?? 200) - grounds.length)
  const kept = rest.slice(0, limit)
  for (const small of rest.slice(limit)) {
    let best = kept[0]!
    let near = Infinity
    for (const k of kept) {
      const d = gap(k, small)
      if (d < near) {
        near = d
        best = k
      }
    }
    absorb(best, small)
  }
  const looks = new Map<string, number>()
  // Same size (to 1%, either way round) and as many triangles.
  const step = diagonal * 0.0015
  const lookOf = (s: Shell) => {
    const w = [size(s, 0), size(s, 2)].map((v) => Math.round(v / step)).sort((a, b) => a - b)
    const key = `${s.triangles.length}|${w.join('x')}x${Math.round(size(s, 1) / step)}`
    let look = looks.get(key)
    if (look === undefined) looks.set(key, (look = looks.size))
    return look
  }
  return [...grounds.map((s) => ({ ...s, ground: true })), ...kept.map((s) => ({ ...s, ground: false }))].map((s) => ({ ...s, alike: lookOf(s) }))
}
