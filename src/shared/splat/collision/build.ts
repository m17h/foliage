/**
 * Collision from a splat: the whole pipeline, plain synchronous code that
 * runs in a worker (the editor), in tests and in the benchmark.
 *
 * 1. Prepare: centres and covariances through the scene's coordinate fix;
 *    nearly transparent splats and huge blobs (fog, sky) are left out.
 * 2. Floor and up (floor.ts), unless the user said which way is up.
 * 3. A coarse opacity field of the whole capture: its small solid parts in
 *    mid-air are floaters, and their splats are dropped. It also keeps the
 *    colours the light probes are made from.
 * 4. The fine field, chunk by chunk (with an overlap so chunks meet): solid
 *    where the cover passes the threshold, minus what the user painted
 *    away and anything above "ignore above"; holes closed; leftover specks
 *    and floaters the coarse field missed (detached parts under ~0.45 m)
 *    removed; floors thickened downwards so fast things don't pass
 *    through; then surface nets and quadric simplification.
 * 5. The same at half the detail with bigger holes closed: the camera's
 *    mesh (smoother, so the third-person camera glides along walls).
 * 6. Light probes over the walkable area (probes.ts).
 *
 * Every chunk is its own mesh (a Rapier trimesh each), so big worlds stay
 * cheap and a local change could rebuild only what it touched.
 */
import type { SplatCloud } from '../data'
import { findFloor, type FloorInfo } from './floor'
import { close, components, removeSmallParts, smooth } from './grid'
import { surfaceNets, type IndexedMesh } from './mesh'
import { simplifyMesh } from './simplify'
import { fieldFor, prepareSplats, voxelize, type Box3, type PreparedSplats, type VoxelGrid } from './voxelize'
import { makeProbes, type ProbeGrid } from './probes'
import type { Frame } from './gauss'

export interface Sphere {
  center: [number, number, number]
  radius: number
}

export interface Blocker {
  center: [number, number, number]
  /** Full size (m). */
  size: [number, number, number]
  /** Turn about up (degrees). */
  turn?: number
}

export interface CollisionSettings {
  /** 0 (coarse, fast) .. 1 (fine); 0.5 by default. */
  detail?: number
  /** Leave out everything more than this many metres above the floor (ceilings, tree tops); null = keep all. */
  ignoreAbove?: number | null
  /** Places painted away (spheres in the splat's corrected frame). */
  removed?: Sphere[]
  /** Hand-made blocker boxes (added as boxes, not meshed). */
  blockers?: Blocker[]
  /** How opaque a place must be to count as solid (0..1, default 0.5). */
  solidity?: number
  /** Gaps up to about this wide (m) are closed (default 0.15). */
  holes?: number
  /** "This way is up" from the user: skips the search. */
  up?: [number, number, number]
  /** Make light probes (default true). */
  probes?: boolean
}

export interface MeshChunk {
  positions: Float32Array
  indices: Uint32Array
  min: [number, number, number]
  max: [number, number, number]
}

export interface CollisionStats {
  splats: number
  used: number
  floaters: number
  voxel: number
  triangles: number
  cameraTriangles: number
  chunks: number
  ms: number
  /** Milliseconds per stage. */
  stages: Record<string, number>
}

export interface CollisionResult {
  floor: FloorInfo | null
  player: MeshChunk[]
  camera: MeshChunk[]
  probes: ProbeGrid | null
  /** The box the collision covers (framed space). */
  bounds: Box3
  stats: CollisionStats
}

export type Progress = (stage: string, fraction: number) => void

export class BuildCancelled extends Error {
  constructor() {
    super('Collision building was cancelled.')
  }
}

export interface BuildOptions {
  frame?: Frame
  settings?: CollisionSettings
  onProgress?: Progress
  /** Checked between steps; set `cancelled` to stop. */
  signal?: { cancelled: boolean }
}

/** Voxel size for a region and detail (m). */
export function voxelSizeFor(box: Box3, detail: number): number {
  const vol = Math.max(1e-3, (box.max[0] - box.min[0]) * (box.max[1] - box.min[1]) * (box.max[2] - box.min[2]))
  const base = Math.min(0.6, Math.max(0.04, Math.cbrt(vol / 3e6)))
  // detail 0 -> x2, 0.5 -> x1, 1 -> x0.55
  const k = detail <= 0.5 ? 2 - detail * 2 : 1 - (detail - 0.5) * 0.9
  let h = base * k
  // Never more than ~60 million voxels.
  h = Math.max(h, Math.cbrt(vol / 6e7))
  return Math.max(0.02, h)
}

function robustBox(prepared: PreparedSplats, lo = 0.002, hi = 0.998): Box3 {
  const n = prepared.count
  const step = Math.max(1, Math.floor(n / 60000))
  const axes = [[], [], []] as number[][]
  for (let k = 0; k < n; k += step) for (let a = 0; a < 3; a++) axes[a]!.push(prepared.pos[k * 3 + a]!)
  const min: [number, number, number] = [0, 0, 0]
  const max: [number, number, number] = [0, 0, 0]
  for (let a = 0; a < 3; a++) {
    const v = axes[a]!.sort((x, y) => x - y)
    min[a] = v[Math.floor(lo * (v.length - 1))] ?? 0
    max[a] = v[Math.ceil(hi * (v.length - 1))] ?? 0
  }
  return { min, max }
}

function solidOf(grid: VoxelGrid, threshold: number): Uint8Array {
  const s = new Uint8Array(grid.t.length)
  for (let i = 0; i < s.length; i++) s[i] = grid.t[i]! > threshold ? 1 : 0
  return s
}

/** Clears voxels painted away or above the ignore height. */
function carve(solid: Uint8Array, grid: VoxelGrid, settings: CollisionSettings, floor: FloorInfo | null): void {
  const removed = settings.removed ?? []
  const above = settings.ignoreAbove
  if (!removed.length && (above === null || above === undefined || !floor)) return
  const { nx, ny, nz, h, origin } = grid
  const up = floor?.up ?? [0, 1, 0]
  const fh = floor?.height ?? 0
  for (let z = 0; z < nz; z++) {
    const pz = origin[2] + z * h
    for (let y = 0; y < ny; y++) {
      const py = origin[1] + y * h
      for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z)
        if (!solid[i]) continue
        const px = origin[0] + x * h
        if (above !== null && above !== undefined && floor && px * up[0] + py * up[1] + pz * up[2] - fh > above) {
          solid[i] = 0
          continue
        }
        for (const s of removed) {
          const dx = px - s.center[0], dy = py - s.center[1], dz = pz - s.center[2]
          if (dx * dx + dy * dy + dz * dz < s.radius * s.radius) {
            solid[i] = 0
            break
          }
        }
      }
    }
  }
}

/** Floors (solid with open space above) grow `k` voxels downwards. Only for an up near ±Y. */
function thickenFloors(solid: Uint8Array, g: { nx: number; ny: number; nz: number }, k: number, upSign: 1 | -1): void {
  if (k <= 0) return
  const { nx, ny, nz } = g
  const sxy = nx * ny
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      for (let y = 0; y < ny; y++) {
        const i = x + nx * y + sxy * z
        if (solid[i] !== 1) continue
        const ay = y + upSign
        if (ay < 0 || ay >= ny || solid[x + nx * ay + sxy * z]) continue
        for (let j = 1; j <= k; j++) {
          const by = y - upSign * j
          if (by < 0 || by >= ny) break
          const b = x + nx * by + sxy * z
          if (!solid[b]) solid[b] = 2
        }
      }
    }
  }
  for (let i = 0; i < solid.length; i++) if (solid[i] === 2) solid[i] = 1
}

function boundsOf(mesh: IndexedMesh): { min: [number, number, number]; max: [number, number, number] } {
  const p = mesh.positions
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      if (p[i + a]! < min[a]!) min[a] = p[i + a]!
      if (p[i + a]! > max[a]!) max[a] = p[i + a]!
    }
  }
  return { min, max }
}

interface PassOptions {
  h: number
  closeR: number
  thicken: number
  maxError: number
  minPart: number
  /** Detached parts that fit in a box this many voxels across are floaters too (0: off). */
  floaterSpan: number
  /** Triangles per chunk to aim for on curved surfaces. */
  budget: number
  /** How far (m) up-facing surfaces are moved down onto the middle of the solid layer. */
  settle: number
  stage: string
}

/**
 * The solid layer a surface of splats makes is about two voxels thick, and
 * the mesh lies on its outside: floors come out a voxel too high. Surfaces
 * facing up (the ones things stand on, thickened below) are moved back down
 * along their normal by `amount`; walls stay (a thin wall must not lose its
 * thickness, and a voxel there is never seen). The normal comes from the
 * field's gradient, which neighbouring chunks share, so seams move alike.
 */
function settle(
  mesh: IndexedMesh,
  field: Float32Array,
  g: { nx: number; ny: number; nz: number; h: number; origin: [number, number, number] },
  up: readonly number[],
  amount: number,
  raw?: Float32Array,
  solidT = 0.69,
  floor?: FloorInfo | null,
): void {
  // A one-plane floor: up-facing surfaces within its fuzz are the floor itself (flat to walk on).
  // Above it only its fuzz (curbs and steps stay); below it up to 30 cm (a level floor has no hidden pits:
  // trained captures put textureless patches of floor too low).
  const snap = floor?.planar && floor.thickness !== undefined ? Math.min(0.2, Math.max(0.04, floor.thickness * 3)) : 0
  const snapBelow = snap ? Math.max(snap, 0.3) : 0
  const p = mesh.positions
  const { nx, ny, nz, h, origin } = g
  const sxy = nx * ny
  const at = (x: number, y: number, z: number) => field[Math.min(nx - 1, Math.max(0, x)) + nx * Math.min(ny - 1, Math.max(0, y)) + sxy * Math.min(nz - 1, Math.max(0, z))]!
  // Trilinear sample of the raw opacity field (T) at a world point.
  const tAt = (wx: number, wy: number, wz: number): number => {
    const fx = (wx - origin[0]) / h, fy = (wy - origin[1]) / h, fz = (wz - origin[2]) / h
    const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz)
    const tx = fx - x0, ty = fy - y0, tz = fz - z0
    let v = 0
    for (let k = 0; k < 8; k++) {
      const x = Math.min(nx - 1, Math.max(0, x0 + (k & 1))), y = Math.min(ny - 1, Math.max(0, y0 + ((k >> 1) & 1))), z = Math.min(nz - 1, Math.max(0, z0 + ((k >> 2) & 1)))
      v += raw![x + nx * y + sxy * z]! * (k & 1 ? tx : 1 - tx) * ((k >> 1) & 1 ? ty : 1 - ty) * ((k >> 2) & 1 ? tz : 1 - tz)
    }
    return v
  }
  // How far down the ridge is looked for: through haze lying on a fuzzy trained floor, not through a table.
  const depth = Math.max(amount * 1.5, Math.min(0.45, h * 6))
  const step = h * 0.35
  for (let v = 0; v < p.length; v += 3) {
    const fx = (p[v]! - origin[0]) / h, fy = (p[v + 1]! - origin[1]) / h, fz = (p[v + 2]! - origin[2]) / h
    const x = Math.floor(fx), y = Math.floor(fy), z = Math.floor(fz)
    // Gradient summed over the 8 corners of the cell (central differences).
    let gx = 0, gy = 0, gz = 0
    for (let k = 0; k < 8; k++) {
      const cx = x + (k & 1), cy = y + ((k >> 1) & 1), cz = z + ((k >> 2) & 1)
      gx += at(cx + 1, cy, cz) - at(cx - 1, cy, cz)
      gy += at(cx, cy + 1, cz) - at(cx, cy - 1, cz)
      gz += at(cx, cy, cz + 1) - at(cx, cy, cz - 1)
    }
    const l = Math.sqrt(gx * gx + gy * gy + gz * gz)
    if (l <= 1e-6) continue
    // Outward normal: the field falls going out.
    const ox = -gx / l, oy = -gy / l, oz = -gz / l
    const facing = ox * up[0]! + oy * up[1]! + oz * up[2]!
    const k = Math.min(1, Math.max(0, (facing - 0.35) / 0.3))
    if (k <= 0) continue
    let move = amount
    if (raw) {
      // Down along up to the densest point of the solid run below (where the surface's splats are), never
      // past where it stops being solid. Thin surfaces (one layer of discs) end up at their middle, as before.
      let best = -1, bestT = 0, solid = false
      for (let d = 0; d <= depth; d += step) {
        const t = tAt(p[v]! - up[0]! * d, p[v + 1]! - up[1]! * d, p[v + 2]! - up[2]! * d)
        if (t >= solidT) solid = true
        else if (solid && t < solidT * 0.5) break
        if (t > bestT * 1.02) {
          bestT = t
          best = d
        }
      }
      if (best >= 0) move = best
    }
    p[v]! -= up[0]! * move * k
    p[v + 1]! -= up[1]! * move * k
    p[v + 2]! -= up[2]! * move * k
    if (snap && k > 0.6) {
      const off = p[v]! * up[0]! + p[v + 1]! * up[1]! + p[v + 2]! * up[2]! - floor!.height
      if (off < snap && off > -snapBelow) {
        p[v]! -= up[0]! * off
        p[v + 1]! -= up[1]! * off
        p[v + 2]! -= up[2]! * off
      }
    }
  }
}

/** Floaters are detached parts smaller than this (m) each way. */
const FLOATER = 0.45

/** One meshing pass over the region, chunk by chunk. */
function meshPass(
  cloud: SplatCloud,
  prepared: PreparedSplats,
  keep: Uint8Array,
  region: Box3,
  settings: CollisionSettings,
  floor: FloorInfo | null,
  pass: PassOptions,
  options: BuildOptions,
): MeshChunk[] {
  const { h } = pass
  const N = [0, 1, 2].map((a) => Math.max(1, Math.ceil((region.max[a]! - region.min[a]!) / h)))
  const C = 96
  // Overlap: wide enough that a floater reaching into a chunk's core is seen whole there (a part that
  // still reaches the grid's face is bigger than a floater), so neighbours agree and leave no halves.
  const O = Math.max(pass.closeR + 3, pass.floaterSpan + 2)
  const counts = N.map((n) => Math.max(1, Math.ceil(n / C)))
  const total = counts[0]! * counts[1]! * counts[2]!
  // Which splats touch which chunk.
  const bins: number[][] = Array.from({ length: total }, () => [])
  const cw = C * h
  for (let k = 0; k < prepared.count; k++) {
    if (!keep[k]) continue
    const r = prepared.radius[k]! + (O + 1) * h
    const lo = [0, 0, 0], hi = [0, 0, 0]
    let outside = false
    for (let a = 0; a < 3; a++) {
      const p = prepared.pos[k * 3 + a]! - region.min[a]!
      lo[a] = Math.max(0, Math.floor((p - r) / cw))
      hi[a] = Math.min(counts[a]! - 1, Math.floor((p + r) / cw))
      if (lo[a]! > hi[a]!) outside = true
    }
    if (outside) continue
    for (let cz = lo[2]!; cz <= hi[2]!; cz++) for (let cy = lo[1]!; cy <= hi[1]!; cy++) for (let cx = lo[0]!; cx <= hi[0]!; cx++) {
      bins[cx + counts[0]! * (cy + counts[1]! * cz)]!.push(k)
    }
  }
  const threshold = fieldFor(settings.solidity ?? 0.5)
  const upSign: 1 | -1 | 0 = floor ? (floor.up[1] > 0.9 ? 1 : floor.up[1] < -0.9 ? -1 : 0) : 1
  const out: MeshChunk[] = []
  let done = 0
  for (let cz = 0; cz < counts[2]!; cz++) for (let cy = 0; cy < counts[1]!; cy++) for (let cx = 0; cx < counts[0]!; cx++) {
    if (options.signal?.cancelled) throw new BuildCancelled()
    const bin = bins[cx + counts[0]! * (cy + counts[1]! * cz)]!
    options.onProgress?.(pass.stage, done / total)
    done++
    if (!bin.length) continue
    const ci = [cx, cy, cz]
    // Chunk box in voxels: core [c*C, c*C+C) clamped to N, plus overlap O.
    const v0 = ci.map((c) => c * C - O)
    const v1 = ci.map((c, a) => Math.min(N[a]!, c * C + C) + O)
    const box: Box3 = {
      min: [region.min[0] + v0[0]! * h, region.min[1] + v0[1]! * h, region.min[2] + v0[2]! * h],
      max: [region.min[0] + v1[0]! * h, region.min[1] + v1[1]! * h, region.min[2] + v1[2]! * h],
    }
    const grid = voxelize(cloud, prepared, box, h, { subset: bin })
    const g = { nx: grid.nx, ny: grid.ny, nz: grid.nz }
    let solid = solidOf(grid, threshold)
    carve(solid, grid, settings, floor)
    solid = close(solid, g, pass.closeR)
    // Specks and floaters before floors are thickened (thickening would make a speck big enough to stay).
    // Only parts reaching the grid's outer face may go on in the next chunk; the rest are seen whole.
    removeSmallParts(solid, g, pass.minPart, 1, pass.floaterSpan)
    if (upSign !== 0) thickenFloors(solid, g, pass.thicken, upSign)
    // Outside the whole region: nothing (so the edge of the world is open, not walled).
    const field = smooth(solid, g)
    const core = {
      min: [O, O, O] as [number, number, number],
      max: [O + (v1[0]! - O - (v0[0]! + O)), O + (v1[1]! - O - (v0[1]! + O)), O + (v1[2]! - O - (v0[2]! + O))] as [number, number, number],
    }
    const raw = surfaceNets(field, grid, 0.5, core)
    if (!raw.indices.length) continue
    if (pass.settle > 0) settle(raw, field, grid, floor?.up ?? [0, 1, 0], pass.settle, grid.t, threshold, floor)
    let simple = simplifyMesh(raw, { maxError: pass.maxError })
    // Curved ground: keep each chunk to a few thousand triangles, moving the surface at most ~1.2 voxels.
    if (simple.indices.length / 3 > pass.budget) simple = simplifyMesh(simple, { maxError: h * 1.2, targetTriangles: pass.budget })
    if (!simple.indices.length) continue
    const b = boundsOf(simple)
    out.push({ positions: simple.positions, indices: simple.indices, min: b.min, max: b.max })
  }
  options.onProgress?.(pass.stage, 1)
  return out
}

/** Builds the collision of a cloud. Throws `BuildCancelled` when `signal.cancelled` turns true. */
export function buildCollision(cloud: SplatCloud, options: BuildOptions = {}): CollisionResult {
  const started = now()
  const stages: Record<string, number> = {}
  let t = now()
  const lap = (name: string) => {
    const n = now()
    stages[name] = Math.round(n - t)
    t = n
  }
  const settings = options.settings ?? {}
  const frame = options.frame ?? null
  const progress = options.onProgress ?? (() => {})
  progress('Reading the splats', 0)
  const prepared = prepareSplats(cloud, frame, { minOpacity: 0.08, maxScale: 1.5 }, (f) => progress('Reading the splats', f))
  lap('prepare')
  const emptyResult = (floor: FloorInfo | null): CollisionResult => ({
    floor,
    player: [],
    camera: [],
    probes: null,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    stats: { splats: cloud.count, used: 0, floaters: 0, voxel: 0, triangles: 0, cameraTriangles: 0, chunks: 0, ms: Math.round(now() - started), stages },
  })
  if (prepared.count === 0) return emptyResult(null)
  if (options.signal?.cancelled) throw new BuildCancelled()
  progress('Finding the floor', 0)
  const floor = findFloor(cloud, frame, settings.up ? { up: settings.up } : {})
  lap('floor')
  const box = robustBox(prepared)
  const region: Box3 = { min: [box.min[0] - 0.4, box.min[1] - 0.4, box.min[2] - 0.4], max: [box.max[0] + 0.4, box.max[1] + 0.4, box.max[2] + 0.4] }
  // Below the floor there is nothing to stand on: trim the region a little under it (keeps a thick floor).
  if (floor && Math.abs(floor.up[1]) > 0.9) {
    const fy = floor.height * Math.sign(floor.up[1])
    if (floor.up[1] > 0) region.min[1] = Math.max(region.min[1], fy - 1.0)
    else region.max[1] = Math.min(region.max[1], fy + 1.0)
    if (settings.ignoreAbove !== null && settings.ignoreAbove !== undefined) {
      if (floor.up[1] > 0) region.max[1] = Math.min(region.max[1], fy + settings.ignoreAbove + 0.2)
      else region.min[1] = Math.max(region.min[1], fy - settings.ignoreAbove - 0.2)
    }
  }
  const h = voxelSizeFor(region, settings.detail ?? 0.5)
  // 3. Coarse field: floaters and colours.
  if (options.signal?.cancelled) throw new BuildCancelled()
  progress('Removing floaters', 0)
  const vol = (region.max[0] - region.min[0]) * (region.max[1] - region.min[1]) * (region.max[2] - region.min[2])
  const hc = Math.max(h * 3, Math.cbrt(vol / 4e6), 0.08)
  const coarse = voxelize(cloud, prepared, region, hc, { colors: true, blur: 0.4 })
  const cg = { nx: coarse.nx, ny: coarse.ny, nz: coarse.nz }
  const coarseSolid = close(solidOf(coarse, fieldFor(0.4)), cg, 1)
  const { labels, sizes } = components(coarseSolid, cg)
  let largest = 0
  for (let l = 1; l < sizes.length; l++) largest = Math.max(largest, sizes[l]!)
  // A floater is a small solid part: under ~(0.45 m)³ and much smaller than the main structure.
  const minCells = Math.max(3, Math.min(largest * 0.02, Math.pow(FLOATER / hc, 3)))
  const keep = new Uint8Array(prepared.count).fill(1)
  let floaters = 0
  for (let k = 0; k < prepared.count; k++) {
    const x = Math.round((prepared.pos[k * 3]! - coarse.origin[0]) / hc)
    const y = Math.round((prepared.pos[k * 3 + 1]! - coarse.origin[1]) / hc)
    const z = Math.round((prepared.pos[k * 3 + 2]! - coarse.origin[2]) / hc)
    if (x < 0 || y < 0 || z < 0 || x >= cg.nx || y >= cg.ny || z >= cg.nz) continue
    const l = labels[x + cg.nx * (y + cg.ny * z)]!
    if (l && sizes[l]! < minCells) {
      keep[k] = 0
      floaters++
    }
  }
  lap('floaters')
  // Floaters the coarse field missed (too faint there, or blurred into a wall): in the fine field, a
  // detached part under FLOATER m each way, unless the whole capture is that small (one object).
  const floaterSize = largest * 0.02 >= Math.pow(FLOATER / hc, 3) ? FLOATER : 0
  // 4. Player mesh.
  const holes = settings.holes ?? 0.15
  const walkPass = (hh: number, stage: string) => ({
    h: hh,
    closeR: Math.max(1, Math.round(holes / 2 / hh)),
    thicken: Math.max(1, Math.round(0.12 / hh)),
    maxError: Math.max(hh * 0.4, 0.035),
    minPart: Math.max(4, Math.round(Math.pow(0.12 / hh, 3))),
    floaterSpan: Math.round(floaterSize / hh),
    budget: 3500,
    settle: hh * 0.9,
    stage,
  })
  // Big worlds: what characters walk on (the floor up to a little over head height) at a finer detail
  // than ceilings and the tops of walls, so stairs and kerbs stay right however large the capture is.
  let player: MeshChunk[]
  const fy = floor?.planar && floor.up[1] > 0.9 ? floor.height / floor.up[1] : null
  const walkTop = fy !== null ? fy + Math.min(2.4, Math.max(1.6, (floor!.top || 2.4) * 0.85)) : null
  const area = (region.max[0] - region.min[0]) * (region.max[2] - region.min[2])
  const hf = walkTop !== null ? Math.max(0.05, Math.min(h, Math.cbrt((area * (walkTop - region.min[1])) / 12e6))) : h
  if (walkTop !== null && hf < h * 0.8 && walkTop < region.max[1] - h) {
    const low: Box3 = { min: [...region.min], max: [region.max[0], walkTop, region.max[2]] }
    const high: Box3 = { min: [region.min[0], walkTop, region.min[2]], max: [...region.max] }
    player = [
      ...meshPass(cloud, prepared, keep, low, settings, floor, walkPass(hf, 'Making the ground and walls'), options),
      ...meshPass(cloud, prepared, keep, high, settings, floor, { ...walkPass(h, 'Making the upper walls'), settle: 0 }, options),
    ]
    stages.walkVoxel = Math.round(hf * 1000)
  } else player = meshPass(cloud, prepared, keep, region, settings, floor, walkPass(h, 'Making the ground and walls'), options)
  lap('player')
  // 5. Camera mesh.
  const hcam = h * 2
  const camera = meshPass(cloud, prepared, keep, region, { ...settings, removed: settings.removed }, floor, {
    h: hcam,
    closeR: Math.max(1, Math.round(Math.max(holes, 0.3) / 2 / hcam)),
    thicken: 0,
    maxError: hcam * 0.5,
    minPart: Math.max(4, Math.round(Math.pow(0.25 / hcam, 3))),
    floaterSpan: Math.round(floaterSize / hcam),
    budget: 1200,
    settle: 0,
    stage: 'Making the camera mesh',
  }, options)
  lap('camera')
  // 6. Light probes.
  const probes = settings.probes === false ? null : makeProbes(coarse, floor, coarseSolid)
  lap('probes')
  const tris = (list: MeshChunk[]) => list.reduce((n, c) => n + c.indices.length / 3, 0)
  return {
    floor,
    player,
    camera,
    probes,
    bounds: region,
    stats: {
      splats: cloud.count,
      used: prepared.count - floaters,
      floaters,
      voxel: Math.round(h * 1000) / 1000,
      triangles: tris(player),
      cameraTriangles: tris(camera),
      chunks: player.length,
      ms: Math.round(now() - started),
      stages,
    },
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

export type { VoxelGrid }
