/**
 * Non-destructive edits of a splat: the `*.edits.json` file next to it
 * (`foliage.splat-edits`) and the pure functions that apply it.
 *
 *   {
 *     "format": "foliage.splat-edits", "version": 1,
 *     "ops": [
 *       { "op": "keep", "shapes": [{ "kind": "box", "center": [0, 1, 0], "size": [8, 3, 6] }], "label": "Crop" },
 *       { "op": "clean", "strength": 0.5 },
 *       { "op": "delete", "shapes": [{ "kind": "sphere", "center": [1, 2, 0], "radius": 0.3 }] },
 *       { "op": "delete", "shapes": [...], "label": "Hidden part", "enabled": false }
 *     ]
 *   }
 *
 * Ops run in order on the file's cloud; every shape is in the FILE's own
 * frame (the editor converts from the scene with the inverse of the
 * component's `fix`), so changing the fix (straighten, real size, turn)
 * never moves an edit relative to the splats. Selections are analytic, never
 * lists of splat numbers: spheres (the brush), boxes (turned or not) and
 * prisms (the lasso: a polygon seen from a camera, through everything behind
 * it, stored as the camera's view matrix and the polygon on its image plane),
 * so files stay small, readable and diff-friendly, and still mean the same
 * after the source is re-saved.
 *
 * - `keep`: only splats inside one of the shapes stay (crop; "split off"
 *   gives the new object this op with the selection).
 * - `delete`: splats inside any shape go (erase, cut away, hide: a delete
 *   with `enabled: false` is kept in the list and can be turned back on).
 * - `clean`: removes floaters and fog automatically, by `strength` (0..1).
 * - `transform`: a 4x4 applied to the splats (merging and baking use it).
 *
 * Splat core applies the list when a splat loads (editor and Play) and
 * caches the result by `editsKey`; baking writes `applyEdits` into a new file.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { filterCloud, transformCloud, type SplatCloud } from './data'
import { prepareSplats, voxelize } from './collision/voxelize'
import { components } from './collision/grid'
import { fieldFor } from './collision/voxelize'

export const SPLAT_EDITS_FORMAT = 'foliage.splat-edits'

const Vec3 = z.tuple([z.number(), z.number(), z.number()])
const Quat = z.tuple([z.number(), z.number(), z.number(), z.number()])

export const EditShapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sphere'), center: Vec3, radius: z.number().positive() }),
  z.object({
    kind: z.literal('box'),
    center: Vec3,
    /** Full size along the box's own axes. */
    size: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
    /** Rotation (x, y, z, w) of the box; omitted = axis-aligned. */
    rotation: Quat.optional(),
  }),
  z.object({
    kind: z.literal('prism'),
    /** File frame -> camera space (column-major 4x4; the camera looks down -Z). */
    view: z.array(z.number()).length(16),
    /** The polygon on the camera's image plane at distance 1: (x / -z, y / -z) of each corner. */
    points: z.array(z.tuple([z.number(), z.number()])).min(3).max(2000),
    /** Only between these distances from the camera (default 0 .. infinity). */
    near: z.number().min(0).optional(),
    far: z.number().positive().optional(),
    /** Orthographic camera: points are camera-space x, y directly. */
    ortho: z.boolean().optional(),
  }),
])
export type EditShape = z.infer<typeof EditShapeSchema>

const OpBase = {
  /** Shown in the edits list ("Crop", "Hidden part"...). */
  label: z.string().max(80).optional(),
  /** Off: kept in the list but not applied (hide / show). */
  enabled: z.boolean().optional(),
}

export const EditOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('keep'), shapes: z.array(EditShapeSchema).min(1).max(500), ...OpBase }),
  z.object({ op: z.literal('delete'), shapes: z.array(EditShapeSchema).min(1).max(5000), ...OpBase }),
  z.object({ op: z.literal('clean'), strength: z.number().min(0).max(1), ...OpBase }),
  z.object({ op: z.literal('transform'), matrix: z.array(z.number()).length(16), ...OpBase }),
])
export type EditOp = z.infer<typeof EditOpSchema>

export const SplatEditsSchema = z.object({
  format: formatField(SPLAT_EDITS_FORMAT),
  version: z.literal(1).default(1),
  ops: z.array(EditOpSchema).max(2000).default([]),
})
export type SplatEdits = z.infer<typeof SplatEditsSchema>

export function emptyEdits(): SplatEdits {
  return { format: SPLAT_EDITS_FORMAT, version: 1, ops: [] }
}

/** `assets/splats/room.spz` -> `assets/splats/room.edits.json`. */
export function editsPathFor(splatFile: string): string {
  return splatFile.replace(/\.[^./\\]+$/, '') + '.edits.json'
}

/**
 * Reads an edits file's text. Problems come back as one clear message
 * (for the person and the AI), never a throw.
 */
export function parseEdits(text: string): { edits: SplatEdits } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { error: `The edits file is not valid JSON: ${(e as Error).message}` }
  }
  const r = SplatEditsSchema.safeParse(raw)
  if (r.success) return { edits: r.data }
  const issue = r.error.issues[0]
  const at = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
  return { error: `The edits file is not a foliage.splat-edits file${at}: ${issue?.message ?? 'unknown problem'}. Ops are keep, delete, clean and transform; shapes are sphere, box and prism.` }
}

export function serializeEdits(edits: SplatEdits): string {
  return JSON.stringify(edits, null, 2) + '\n'
}

/** A short stable key of the ops that apply (for caching edited clouds). Two lists that edit alike give the same key. */
export function editsKey(edits: SplatEdits | null | undefined): string {
  if (!edits) return 'none'
  const live = edits.ops.filter((o) => o.enabled !== false).map(({ label: _l, enabled: _e, ...rest }) => rest)
  if (!live.length) return 'none'
  // FNV-1a over the canonical JSON.
  const text = JSON.stringify(live)
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x5bd1e995)
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + live.length.toString(36)
}

// ------------------------------------------------------------------ shapes

/** Point-in-shape test, compiled once per shape. */
export function shapeTest(shape: EditShape): (x: number, y: number, z: number) => boolean {
  if (shape.kind === 'sphere') {
    const [cx, cy, cz] = shape.center
    const r2 = shape.radius * shape.radius
    return (x, y, z) => (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= r2
  }
  if (shape.kind === 'box') {
    const [cx, cy, cz] = shape.center
    const hx = shape.size[0] / 2, hy = shape.size[1] / 2, hz = shape.size[2] / 2
    if (!shape.rotation) return (x, y, z) => Math.abs(x - cx) <= hx && Math.abs(y - cy) <= hy && Math.abs(z - cz) <= hz
    // Inverse rotation of the offset.
    const [qx, qy, qz, qw] = shape.rotation
    const l = Math.hypot(qx, qy, qz, qw) || 1
    const ix = -qx / l, iy = -qy / l, iz = -qz / l, iw = qw / l
    return (x, y, z) => {
      const px = x - cx, py = y - cy, pz = z - cz
      // v' = q^-1 v q
      const tx = 2 * (iy * pz - iz * py), ty = 2 * (iz * px - ix * pz), tz = 2 * (ix * py - iy * px)
      const rx = px + iw * tx + (iy * tz - iz * ty)
      const ry = py + iw * ty + (iz * tx - ix * tz)
      const rz = pz + iw * tz + (ix * ty - iy * tx)
      return Math.abs(rx) <= hx && Math.abs(ry) <= hy && Math.abs(rz) <= hz
    }
  }
  const v = shape.view
  const pts = shape.points
  const near = shape.near ?? 0
  const far = shape.far ?? Infinity
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [px, py] of pts) {
    x0 = Math.min(x0, px); x1 = Math.max(x1, px)
    y0 = Math.min(y0, py); y1 = Math.max(y1, py)
  }
  return (x, y, z) => {
    const cx = v[0]! * x + v[4]! * y + v[8]! * z + v[12]!
    const cy = v[1]! * x + v[5]! * y + v[9]! * z + v[13]!
    const cz = v[2]! * x + v[6]! * y + v[10]! * z + v[14]!
    const d = -cz
    if (!shape.ortho && (d <= 0 || d < near || d > far)) return false
    const u = shape.ortho ? cx : cx / d
    const w = shape.ortho ? cy : cy / d
    if (u < x0 || u > x1 || w < y0 || w > y1) return false
    // Even-odd point in polygon.
    let inside = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]!
      const [xj, yj] = pts[j]!
      if (yi > w !== yj > w && u < ((xj - xi) * (w - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
}

/** Per splat: 1 when its centre is inside any of the shapes. */
export function selectInShapes(cloud: SplatCloud, shapes: readonly EditShape[]): Uint8Array {
  const out = new Uint8Array(cloud.count)
  const tests = shapes.map(shapeTest)
  const p = cloud.positions
  for (let i = 0; i < cloud.count; i++) {
    const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
    for (const t of tests) {
      if (t(x, y, z)) {
        out[i] = 1
        break
      }
    }
  }
  return out
}

// ------------------------------------------------------------------- clean

export interface CleanReport {
  /** Removed for being nearly transparent (fog). */
  fog: number
  /** Removed for floating alone (floaters). */
  floaters: number
  /** Removed for being huge blobs far from everything. */
  blobs: number
}

/**
 * Which splats "clean up" removes at `strength` (0 gentle .. 1 strong):
 * nearly transparent fog (opacity under 0.02..0.2), small solid parts in
 * mid-air (floaters: groups under ~0.2..0.8 m across, away from the main
 * structure, found on a coarse opacity field) and huge blobs. Returns a mask
 * (1 = remove) and the counts by reason.
 */
export function cleanMask(cloud: SplatCloud, strength: number): { remove: Uint8Array; report: CleanReport } {
  const s = Math.max(0, Math.min(1, strength))
  const remove = new Uint8Array(cloud.count)
  const report: CleanReport = { fog: 0, floaters: 0, blobs: 0 }
  if (cloud.count === 0) return { remove, report }
  const minAlpha = 0.02 + s * 0.18
  // Huge blobs: much larger than nearly everything else.
  const sample: number[] = []
  const step = Math.max(1, Math.floor(cloud.count / 20000))
  for (let i = 0; i < cloud.count; i += step) sample.push(Math.max(cloud.scales[i * 3]!, cloud.scales[i * 3 + 1]!, cloud.scales[i * 3 + 2]!))
  sample.sort((a, b) => a - b)
  const big = (sample[Math.floor(sample.length * 0.995)] ?? 1) * (6 - s * 3)
  for (let i = 0; i < cloud.count; i++) {
    if (cloud.opacities[i]! < minAlpha) {
      remove[i] = 1
      report.fog++
    } else if (Math.max(cloud.scales[i * 3]!, cloud.scales[i * 3 + 1]!, cloud.scales[i * 3 + 2]!) > big) {
      remove[i] = 1
      report.blobs++
    }
  }
  // Floaters: small parts of a coarse opacity field.
  const mask = new Uint8Array(cloud.count)
  for (let i = 0; i < cloud.count; i++) mask[i] = remove[i] ? 0 : 1
  const prepared = prepareSplats(cloud, null, { minOpacity: minAlpha, mask })
  if (prepared.count === 0) return { remove, report }
  // Robust box.
  const axes = [[], [], []] as number[][]
  const st = Math.max(1, Math.floor(prepared.count / 50000))
  for (let k = 0; k < prepared.count; k += st) for (let a = 0; a < 3; a++) axes[a]!.push(prepared.pos[k * 3 + a]!)
  const lo: [number, number, number] = [0, 0, 0], hi: [number, number, number] = [0, 0, 0]
  for (let a = 0; a < 3; a++) {
    const v = axes[a]!.sort((x, y) => x - y)
    lo[a] = (v[Math.floor(v.length * 0.001)] ?? 0) - 0.5
    hi[a] = (v[Math.ceil((v.length - 1) * 0.999)] ?? 0) + 0.5
  }
  const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2])
  const hc = Math.max(0.06, Math.cbrt(vol / 4e6))
  const grid = voxelize(cloud, prepared, { min: lo, max: hi }, hc, { blur: 0.4 })
  const g = { nx: grid.nx, ny: grid.ny, nz: grid.nz }
  const solid = new Uint8Array(grid.t.length)
  const thr = fieldFor(0.35)
  for (let i = 0; i < solid.length; i++) solid[i] = grid.t[i]! > thr ? 1 : 0
  // Not closed first: closing would join a floater to the wall beside it.
  const { labels, sizes } = components(solid, g)
  let largest = 0
  for (let l = 1; l < sizes.length; l++) largest = Math.max(largest, sizes[l]!)
  const across = 0.2 + s * 0.6
  const minCells = Math.max(2, Math.min(largest * 0.05, Math.pow(across / hc, 3)))
  // Splats outside the robust box (far strays) count as floaters too.
  for (let k = 0; k < prepared.count; k++) {
    const i = prepared.index[k]!
    const x = Math.round((prepared.pos[k * 3]! - grid.origin[0]) / hc)
    const y = Math.round((prepared.pos[k * 3 + 1]! - grid.origin[1]) / hc)
    const z = Math.round((prepared.pos[k * 3 + 2]! - grid.origin[2]) / hc)
    let floater = false
    if (x < 0 || y < 0 || z < 0 || x >= g.nx || y >= g.ny || z >= g.nz) floater = s > 0.2
    else {
      const l = labels[x + g.nx * (y + g.ny * z)]!
      // In empty space (not part of any solid) or in a small part.
      if (l) floater = sizes[l]! < minCells
      else {
        // Not solid itself: a floater when nothing solid is next to it either (surfaces are solid around their splats).
        let near = 0
        for (let dz = -1; dz <= 1 && !near; dz++) for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) {
          const xx = x + dx, yy = y + dy, zz = z + dz
          if (xx < 0 || yy < 0 || zz < 0 || xx >= g.nx || yy >= g.ny || zz >= g.nz) continue
          const n = labels[xx + g.nx * (yy + g.ny * zz)]!
          if (n && sizes[n]! >= minCells) near = 1
        }
        floater = s >= 0.2 && !near
      }
    }
    if (floater) {
      remove[i] = 1
      report.floaters++
    }
  }
  if (s >= 0.2) report.floaters += touchingFloaters(cloud, remove, s)
  return { remove, report }
}

/**
 * Floaters right next to a surface (a coarse field cannot tell them from the
 * wall they float by): splats are grouped by overlap (centres closer than
 * their sizes allow), and small groups that overlap nothing larger go. Marks
 * them in `remove` and returns how many.
 */
function touchingFloaters(cloud: SplatCloud, remove: Uint8Array, strength: number): number {
  const n = cloud.count
  const p = cloud.positions
  const r = new Float32Array(n)
  const sample: number[] = []
  for (let i = 0; i < n; i++) {
    // Not the largest axis: a flat disc touches its neighbours along the surface by its middle size.
    const a = cloud.scales[i * 3]!, b = cloud.scales[i * 3 + 1]!, c = cloud.scales[i * 3 + 2]!
    const mid = a + b + c - Math.max(a, b, c) - Math.min(a, b, c)
    r[i] = Math.min(0.3, Math.max(0.003, (Math.max(a, b, c) + mid) / 2))
    if (!remove[i] && i % 17 === 0) sample.push(r[i]!)
  }
  sample.sort((x, y) => x - y)
  const med = sample[sample.length >> 1] ?? 0.02
  const cell = Math.min(0.3, Math.max(0.01, med * 4))
  const key = (x: number, y: number, z: number) => (Math.floor(x / cell) * 73856093) ^ (Math.floor(y / cell) * 19349663) ^ (Math.floor(z / cell) * 83492791)
  const buckets = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    if (remove[i] || cloud.opacities[i]! < 0.05) continue
    const k = key(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!)
    let list = buckets.get(k)
    if (!list) buckets.set(k, (list = []))
    list.push(i)
  }
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  // Groups join where splats overlap; larger splats reach farther than one cell, so a splat looks as far as its size needs.
  for (const [, list] of buckets) {
    for (const i of list) {
      const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
      const reach = Math.min(3, Math.ceil((r[i]! * 2) / cell))
      for (let dz = -reach; dz <= reach; dz++) for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const other = buckets.get(key(x + dx * cell, y + dy * cell, z + dz * cell))
        if (!other) continue
        for (const j of other) {
          if (j <= i) continue
          const d2 = (p[j * 3]! - x) ** 2 + (p[j * 3 + 1]! - y) ** 2 + (p[j * 3 + 2]! - z) ** 2
          const t = r[i]! + r[j]!
          if (d2 < t * t) {
            const a = find(i), b = find(j)
            if (a !== b) parent[a] = b
          }
        }
      }
    }
  }
  const size = new Map<number, number>()
  for (const [, list] of buckets) for (const i of list) {
    const root = find(i)
    size.set(root, (size.get(root) ?? 0) + 1)
  }
  // Small: a few splats (more at higher strength), never more than 0.2% of the capture.
  const small = Math.max(3, Math.min(n * 0.002, 6 + strength * 30))
  let removed = 0
  for (const [, list] of buckets) for (const i of list) {
    if ((size.get(find(i)) ?? 0) <= small) {
      remove[i] = 1
      removed++
    }
  }
  return removed
}

// ------------------------------------------------------------------- apply

/** Applies one op. */
export function applyOp(cloud: SplatCloud, op: EditOp): SplatCloud {
  if (op.enabled === false) return cloud
  switch (op.op) {
    case 'keep': {
      const sel = selectInShapes(cloud, op.shapes)
      return filterCloud(cloud, (i) => sel[i] === 1)
    }
    case 'delete': {
      const sel = selectInShapes(cloud, op.shapes)
      return filterCloud(cloud, (i) => sel[i] === 0)
    }
    case 'clean': {
      const { remove } = cleanMask(cloud, op.strength)
      return filterCloud(cloud, (i) => remove[i] === 0)
    }
    case 'transform':
      return transformCloud(cloud, op.matrix)
  }
}

/** The cloud with every enabled op applied in order (the input is not changed). */
export function applyEdits(cloud: SplatCloud, edits: SplatEdits | null | undefined): SplatCloud {
  let c = cloud
  for (const op of edits?.ops ?? []) c = applyOp(c, op)
  return c
}

/** How many splats each op removes, in order (for the edits list: "Crop: 12,400 removed"). */
export function editReport(cloud: SplatCloud, edits: SplatEdits): { label: string; removed: number }[] {
  const out: { label: string; removed: number }[] = []
  let c = cloud
  for (const op of edits.ops) {
    const before = c.count
    c = applyOp(c, op)
    out.push({ label: op.label ?? defaultLabel(op), removed: before - c.count })
  }
  return out
}

export function defaultLabel(op: EditOp): string {
  switch (op.op) {
    case 'keep':
      return 'Crop'
    case 'delete':
      return op.enabled === false ? 'Hidden part' : 'Erase'
    case 'clean':
      return 'Clean up'
    case 'transform':
      return 'Move'
  }
}

// ------------------------------------------------------------ frame helpers

/** Inverse of a column-major 4x4 similarity (rotation x scale x mirror + translation). */
export function invertSimilarity(m: ArrayLike<number>): number[] {
  const a = Array.from({ length: 16 }, (_, i) => m[i] ?? 0)
  // General 3x3 inverse of the linear part.
  const [m00, m10, m20, , m01, m11, m21, , m02, m12, m22] = a as number[]
  const det = m00! * (m11! * m22! - m21! * m12!) - m01! * (m10! * m22! - m20! * m12!) + m02! * (m10! * m21! - m20! * m11!)
  const id = det ? 1 / det : 0
  const i00 = (m11! * m22! - m21! * m12!) * id, i01 = (m02! * m21! - m01! * m22!) * id, i02 = (m01! * m12! - m02! * m11!) * id
  const i10 = (m12! * m20! - m10! * m22!) * id, i11 = (m00! * m22! - m02! * m20!) * id, i12 = (m10! * m02! - m00! * m12!) * id
  const i20 = (m10! * m21! - m20! * m11!) * id, i21 = (m20! * m01! - m00! * m21!) * id, i22 = (m00! * m11! - m10! * m01!) * id
  const tx = a[12]!, ty = a[13]!, tz = a[14]!
  return [
    i00, i10, i20, 0,
    i01, i11, i21, 0,
    i02, i12, i22, 0,
    -(i00 * tx + i01 * ty + i02 * tz), -(i10 * tx + i11 * ty + i12 * tz), -(i20 * tx + i21 * ty + i22 * tz), 1,
  ]
}

/** A shape given in the object's frame, moved into the file's frame by `toFile` (the inverse of the fix). */
export function shapeToFile(shape: EditShape, toFile: ArrayLike<number>): EditShape {
  const m = toFile
  const pt = (p: readonly number[]): [number, number, number] => [
    m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!,
    m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!,
    m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!,
  ]
  const scale = Math.cbrt(Math.abs(
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!),
  )) || 1
  if (shape.kind === 'sphere') return { kind: 'sphere', center: pt(shape.center), radius: shape.radius * scale }
  if (shape.kind === 'box') {
    // Rotation of the frame (normalised columns) composed with the box's own.
    const cols = [0, 1, 2].map((c) => {
      const l = Math.hypot(m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!) || 1
      return [m[c * 4]! / l, m[c * 4 + 1]! / l, m[c * 4 + 2]! / l]
    })
    const fq = quatFromColumns(cols as [number[], number[], number[]])
    const bq = shape.rotation ?? [0, 0, 0, 1]
    const q = quatMultiply(fq, bq)
    return { kind: 'box', center: pt(shape.center), size: [shape.size[0] * scale, shape.size[1] * scale, shape.size[2] * scale], rotation: q }
  }
  // Prism: view' = view * inverse(toFile) maps file -> camera.
  const back = invertSimilarity(toFile)
  const v = shape.view
  const out = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0
    for (let k = 0; k < 4; k++) s += v[k * 4 + r]! * back[c * 4 + k]!
    out[c * 4 + r] = s
  }
  return { ...shape, view: out }
}

function quatMultiply(a: readonly number[], b: readonly number[]): [number, number, number, number] {
  const [ax, ay, az, aw] = a as [number, number, number, number]
  const [bx, by, bz, bw] = b as [number, number, number, number]
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

function quatFromColumns(c: [number[], number[], number[]]): [number, number, number, number] {
  const m11 = c[0][0]!, m21 = c[0][1]!, m31 = c[0][2]!
  const m12 = c[1][0]!, m22 = c[1][1]!, m32 = c[1][2]!
  const m13 = c[2][0]!, m23 = c[2][1]!, m33 = c[2][2]!
  const tr = m11 + m22 + m33
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1)
    return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s]
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33)
    return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s]
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33)
    return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s]
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22)
  return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]
}
