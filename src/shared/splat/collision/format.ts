/**
 * A splat's collision on disk, next to the splat:
 *
 *   assets/splats/room.spz
 *   assets/splats/room.collision.json   what the user chose and what was found (readable, diff-friendly)
 *   assets/splats/room.collision.bin    the meshes (and light probes), binary
 *   assets/splats/room.collider.glb     optional: a collider that came with the splat (outside service,
 *                                       "splat from the project's content"); used instead of building one
 *
 * The json (`foliage.splat-collision`):
 *   {
 *     "format": "foliage.splat-collision", "version": 1,
 *     "settings": { "detail": 0.5, "ignoreAbove": null, "removed": [], "blockers": [], "surfaces": [] },
 *     "floor": { "up": [0, 1, 0], "height": 0, "tilt": 0.4, "levels": [...], "top": 2.6, "confidence": 0.9 },
 *     "built": { "edits": "<edits key>", "fix": [16 numbers], "at": "2026-11-15T22:00:00Z" },
 *     "stats": { ... }, "bounds": { "min": [...], "max": [...] },
 *     "mesh": "room.collision.bin", "probes": { "origin": [...], "spacing": [...], "counts": [...] }
 *   }
 *
 * Frames: what the user placed (removed places, blockers, surface regions,
 * "up") is in the splat FILE's own frame; what was built (meshes, probes,
 * floor, bounds) is in the object's frame as it was then, with that fix in
 * `built.fix`. So changing the scene's coordinate fix (straighten, real
 * size, turn) only moves the collision along (make.ts `relativeFix`); it
 * goes stale only when the splats change (`built.edits`).
 *
 * The bin (little-endian): "FSPC", version u32, player chunk count u32,
 * camera chunk count u32, probe float count u32, then per chunk: vertex
 * count u32, index count u32, min 3 x f32, max 3 x f32, positions f32 x 3n,
 * indices u32 x m; then the probe SH floats.
 */
import { z } from 'zod'
import { formatField } from '../../naming'
import type { MeshChunk } from './build'
import type { ProbeGrid } from './probes'

export const SPLAT_COLLISION_FORMAT = 'foliage.splat-collision'

const Vec3 = z.tuple([z.number(), z.number(), z.number()])

export const SurfaceRegionSchema = z.object({
  /** Footstep surface: stone, wood, grass, dirt, sand, snow, metal, water, carpet, tile, gravel. */
  surface: z.string().min(1).max(40),
  center: Vec3,
  size: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
})
export type SurfaceRegion = z.infer<typeof SurfaceRegionSchema>

export const CollisionSettingsSchema = z.object({
  /** 0 coarse .. 1 fine. */
  detail: z.number().min(0).max(1).default(0.5),
  /** Leave out what is more than this far above the floor (m); null keeps all. */
  ignoreAbove: z.number().positive().max(10000).nullable().default(null),
  /** How opaque a place must be to be solid (0..1). */
  solidity: z.number().min(0.05).max(0.95).default(0.5),
  /** Gaps up to this wide are closed (m). */
  holes: z.number().min(0).max(2).default(0.15),
  /** Painted away: no collision inside these spheres. */
  removed: z.array(z.object({ center: Vec3, radius: z.number().positive() })).max(5000).default([]),
  /** Boxes added by hand (walls where the capture has none, invisible blockers). */
  blockers: z.array(z.object({ center: Vec3, size: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]), turn: z.number().optional() })).max(500).default([]),
  /** Footstep surfaces by region; elsewhere the component's `surface` (default stone). */
  surfaces: z.array(SurfaceRegionSchema).max(200).default([]),
  /** "This way is up", set by the user; omitted = found. */
  up: Vec3.optional(),
  /** A collider that came with the splat (`<name>.collider.glb`) is what characters walk on (default true). */
  useCollider: z.boolean().default(true),
})
export type CollisionSettingsFile = z.infer<typeof CollisionSettingsSchema>

export const CollisionFileSchema = z.object({
  format: formatField(SPLAT_COLLISION_FORMAT),
  version: z.literal(1).default(1),
  settings: CollisionSettingsSchema.default(CollisionSettingsSchema.parse({})),
  floor: z
    .object({
      up: Vec3,
      height: z.number(),
      tilt: z.number(),
      levels: z.array(z.object({ height: z.number(), area: z.number() })).default([]),
      top: z.number().default(0),
      confidence: z.number().default(0),
    })
    .nullable()
    .default(null),
  built: z
    .object({
      edits: z.string().default('none'),
      fix: z.array(z.number()).length(16).optional(),
      at: z.string().optional(),
      /** "built" (made here) or "collider" (from a .collider.glb). */
      from: z.enum(['built', 'collider']).default('built'),
    })
    .optional(),
  stats: z.record(z.string(), z.unknown()).optional(),
  bounds: z.object({ min: Vec3, max: Vec3 }).optional(),
  /** The binary file's name (next to this one). */
  mesh: z.string().min(1).max(500).optional(),
  probes: z.object({ origin: Vec3, spacing: Vec3, counts: Vec3 }).nullable().optional(),
})
export type CollisionFile = z.infer<typeof CollisionFileSchema>

function stem(splatFile: string): string {
  return splatFile.replace(/\.[^./\\]+$/, '')
}

/** `assets/splats/room.spz` -> `assets/splats/room.collision.json`. */
export function collisionPathFor(splatFile: string): string {
  return `${stem(splatFile)}.collision.json`
}

export function collisionBinPathFor(splatFile: string): string {
  return `${stem(splatFile)}.collision.bin`
}

/** A collider that came with the splat (outside service, made from the project's content). */
export function colliderGlbPathFor(splatFile: string): string {
  return `${stem(splatFile)}.collider.glb`
}

/** Reads the json; a clear message instead of a throw. */
export function parseCollisionFile(text: string): { file: CollisionFile } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { error: `The collision file is not valid JSON: ${(e as Error).message}` }
  }
  const r = CollisionFileSchema.safeParse(raw)
  if (r.success) return { file: r.data }
  const issue = r.error.issues[0]
  const at = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
  return { error: `The collision file is not a foliage.splat-collision file${at}: ${issue?.message ?? 'unknown problem'}.` }
}

export function serializeCollisionFile(file: CollisionFile): string {
  return JSON.stringify(file, null, 2) + '\n'
}

export interface CollisionMeshes {
  player: MeshChunk[]
  camera: MeshChunk[]
  probeSH: Float32Array | null
}

const MAGIC = 0x43505346 // "FSPC" little-endian

export function encodeCollisionBin(meshes: CollisionMeshes): Uint8Array {
  let bytes = 20
  for (const c of [...meshes.player, ...meshes.camera]) bytes += 8 + 24 + c.positions.length * 4 + c.indices.length * 4
  bytes += (meshes.probeSH?.length ?? 0) * 4
  const buf = new ArrayBuffer(bytes)
  const dv = new DataView(buf)
  let o = 0
  const u32 = (v: number) => {
    dv.setUint32(o, v, true)
    o += 4
  }
  const f32 = (v: number) => {
    dv.setFloat32(o, v, true)
    o += 4
  }
  u32(MAGIC)
  u32(1)
  u32(meshes.player.length)
  u32(meshes.camera.length)
  u32(meshes.probeSH?.length ?? 0)
  for (const c of [...meshes.player, ...meshes.camera]) {
    u32(c.positions.length / 3)
    u32(c.indices.length)
    for (const v of c.min) f32(v)
    for (const v of c.max) f32(v)
    new Float32Array(buf, o, c.positions.length).set(c.positions)
    o += c.positions.length * 4
    new Uint32Array(buf, o, c.indices.length).set(c.indices)
    o += c.indices.length * 4
  }
  if (meshes.probeSH) new Float32Array(buf, o, meshes.probeSH.length).set(meshes.probeSH)
  return new Uint8Array(buf)
}

export function decodeCollisionBin(bytes: Uint8Array): CollisionMeshes {
  const buf = bytes.byteOffset % 4 === 0 ? bytes.buffer : bytes.slice().buffer
  const base = bytes.byteOffset % 4 === 0 ? bytes.byteOffset : 0
  const dv = new DataView(buf, base, bytes.byteLength)
  let o = 0
  const u32 = () => {
    const v = dv.getUint32(o, true)
    o += 4
    return v
  }
  const f32 = () => {
    const v = dv.getFloat32(o, true)
    o += 4
    return v
  }
  if (bytes.byteLength < 20 || u32() !== MAGIC) throw new Error('This is not a Foliage splat collision file (.collision.bin). Build the collision again.')
  const version = u32()
  if (version !== 1) throw new Error(`Splat collision file version ${version} is newer than this Foliage reads. Build the collision again.`)
  const np = u32(), nc = u32(), npr = u32()
  const read = (): MeshChunk => {
    const nv = u32(), ni = u32()
    const min: [number, number, number] = [f32(), f32(), f32()]
    const max: [number, number, number] = [f32(), f32(), f32()]
    if (o + nv * 12 + ni * 4 > bytes.byteLength) throw new Error('The splat collision file is cut short. Build the collision again.')
    const positions = new Float32Array(buf.slice(base + o, base + o + nv * 12))
    o += nv * 12
    const indices = new Uint32Array(buf.slice(base + o, base + o + ni * 4))
    o += ni * 4
    return { positions, indices, min, max }
  }
  const player: MeshChunk[] = []
  const camera: MeshChunk[] = []
  for (let i = 0; i < np; i++) player.push(read())
  for (let i = 0; i < nc; i++) camera.push(read())
  const probeSH = npr ? new Float32Array(buf.slice(base + o, base + o + npr * 4)) : null
  return { player, camera, probeSH }
}

/** Probe grid from the json's description and the bin's floats. */
export function probeGridOf(file: CollisionFile, sh: Float32Array | null): ProbeGrid | null {
  if (!file.probes || !sh) return null
  const [cx, cy, cz] = file.probes.counts
  if (sh.length !== cx * cy * cz * 27) return null
  return { origin: file.probes.origin, spacing: file.probes.spacing, counts: [cx, cy, cz], sh }
}

/** Moves every position of a mesh by a column-major 4x4 (in place) and refits its box. */
export function transformChunk(chunk: MeshChunk, m: ArrayLike<number>): MeshChunk {
  const p = new Float32Array(chunk.positions.length)
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) {
    const x = chunk.positions[i]!, y = chunk.positions[i + 1]!, z = chunk.positions[i + 2]!
    p[i] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
    p[i + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
    p[i + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    for (let a = 0; a < 3; a++) {
      if (p[i + a]! < min[a]!) min[a] = p[i + a]!
      if (p[i + a]! > max[a]!) max[a] = p[i + a]!
    }
  }
  // A mirror turns triangles inside out: swap winding so faces still face out.
  const det =
    m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!)
  let indices = chunk.indices
  if (det < 0) {
    indices = new Uint32Array(chunk.indices)
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1]!
      indices[i + 1] = indices[i + 2]!
      indices[i + 2] = t
    }
  }
  return { positions: p, indices, min, max }
}
