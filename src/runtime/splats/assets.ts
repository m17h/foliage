/**
 * The collision of splat files, loaded once per project URL and shared:
 * `<name>.collision.json` + `.collision.bin` (built by Foliage), else
 * `<name>.collider.glb` (a collider that came with the splat). Each load
 * gives the meshes with BVHs for rays, the probes, the settings and the
 * frame they are in (`builtFix`: the fix they were built with; null for a
 * collider, which is in the file's own frame).
 */
import { TriangleBVH } from '@shared/splat/collision/bvh'
import type { MeshChunk } from '@shared/splat/collision/build'
import {
  collisionBinPathFor,
  colliderGlbPathFor,
  collisionPathFor,
  decodeCollisionBin,
  parseCollisionFile,
  probeGridOf,
  type CollisionFile,
} from '@shared/splat/collision/format'
import { readGlbTriangles } from '@shared/splat/collision/glb'
import type { ProbeGrid } from '@shared/splat/collision/probes'

export interface SplatCollisionData {
  /** The json (null for a collider-only splat). */
  file: CollisionFile | null
  player: MeshChunk[]
  camera: MeshChunk[]
  /** One BVH over all player chunks, one over the camera chunks (in the stored frame). */
  playerBVH: TriangleBVH | null
  cameraBVH: TriangleBVH | null
  probes: ProbeGrid | null
  /** The fix the meshes were built with; null: they are in the splat file's own frame. */
  builtFix: number[] | null
  /** Where it came from. */
  source: 'built' | 'collider'
}

function joinChunks(chunks: readonly MeshChunk[]): TriangleBVH | null {
  if (!chunks.length) return null
  let nv = 0, ni = 0
  for (const c of chunks) {
    nv += c.positions.length
    ni += c.indices.length
  }
  const pos = new Float32Array(nv)
  const idx = new Uint32Array(ni)
  let ov = 0, oi = 0
  for (const c of chunks) {
    pos.set(c.positions, ov)
    const base = ov / 3
    for (let i = 0; i < c.indices.length; i++) idx[oi + i] = c.indices[i]! + base
    ov += c.positions.length
    oi += c.indices.length
  }
  return new TriangleBVH(pos, idx)
}

function boxOf(positions: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
    if (positions[i + a]! < min[a]!) min[a] = positions[i + a]!
    if (positions[i + a]! > max[a]!) max[a] = positions[i + a]!
  }
  return { min, max }
}

/** Builds the data from what was read (also used by the editor right after a build, without a round trip to disk). */
export function collisionData(file: CollisionFile | null, player: MeshChunk[], camera: MeshChunk[], probeSH: Float32Array | null, source: 'built' | 'collider'): SplatCollisionData {
  return {
    file,
    player,
    camera,
    playerBVH: joinChunks(player),
    cameraBVH: joinChunks(camera.length ? camera : player),
    probes: file ? probeGridOf(file, probeSH) : null,
    builtFix: source === 'built' ? (file?.built?.fix ?? null) : null,
    source,
  }
}

export type ReadFile = (path: string) => Promise<Uint8Array | null>

/** Fetches a project file through a URL maker; null when missing. */
export function fetchReader(url: (path: string) => string): ReadFile {
  return async (path) => {
    try {
      const r = await fetch(url(path), { cache: 'no-store' })
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
    } catch {
      return null
    }
  }
}

/** Loads the collision of a splat file; null when it has none. Throws with a clear message on a broken file. */
export async function loadSplatCollision(splatFile: string, read: ReadFile): Promise<SplatCollisionData | null> {
  const jsonBytes = await read(collisionPathFor(splatFile))
  if (jsonBytes) {
    const parsed = parseCollisionFile(new TextDecoder().decode(jsonBytes))
    if ('error' in parsed) throw new Error(`${collisionPathFor(splatFile)}: ${parsed.error}`)
    const file = parsed.file
    if (!file.mesh) {
      // Settings only (blockers, surfaces) over a collider that came with the splat.
      const glb = await read(colliderGlbPathFor(splatFile))
      if (!glb) return collisionData(file, [], [], null, 'built')
      const t = readGlbTriangles(glb)
      const b = boxOf(t.positions)
      return collisionData(file, [{ positions: t.positions, indices: t.indices, ...b }], [], null, 'collider')
    }
    const dir = splatFile.includes('/') ? splatFile.slice(0, splatFile.lastIndexOf('/') + 1) : ''
    const bin = await read(dir + file.mesh)
    if (!bin) throw new Error(`${collisionPathFor(splatFile)} names ${file.mesh}, which is missing. Build the collision again.`)
    const meshes = decodeCollisionBin(bin)
    return collisionData(file, meshes.player, meshes.camera, meshes.probeSH, 'built')
  }
  const glb = await read(colliderGlbPathFor(splatFile))
  if (!glb) return null
  const t = readGlbTriangles(glb)
  const b = boxOf(t.positions)
  return collisionData(null, [{ positions: t.positions, indices: t.indices, ...b }], [], null, 'collider')
}

/** Is `path` one of the files a splat's collision is read from? */
export function isCollisionFileOf(splatFile: string, path: string): boolean {
  return path === collisionPathFor(splatFile) || path === collisionBinPathFor(splatFile) || path === colliderGlbPathFor(splatFile)
}

/** Shared cache of loads, by splat file. */
export class SplatCollisionAssets {
  private loads = new Map<string, Promise<SplatCollisionData | null>>()
  private listeners = new Set<(file: string) => void>()

  constructor(private readonly read: ReadFile, private readonly warn: (message: string) => void = () => {}) {}

  get(splatFile: string): Promise<SplatCollisionData | null> {
    let p = this.loads.get(splatFile)
    if (!p) {
      p = loadSplatCollision(splatFile, this.read).catch((e: unknown) => {
        this.warn((e as Error).message)
        return null
      })
      this.loads.set(splatFile, p)
    }
    return p
  }

  /** Replaces what a file gives without reading it (the editor, right after building). */
  set(splatFile: string, data: SplatCollisionData | null): void {
    this.loads.set(splatFile, Promise.resolve(data))
    for (const l of this.listeners) l(splatFile)
  }

  /** A changed project file: drops the loads it concerns and tells listeners. Returns whether it concerned any. */
  invalidate(path: string): boolean {
    let hit = false
    for (const file of [...this.loads.keys()]) {
      if (isCollisionFileOf(file, path)) {
        this.loads.delete(file)
        hit = true
        for (const l of this.listeners) l(file)
      }
    }
    return hit
  }

  onChange(fn: (splatFile: string) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  whenSettled(files: Iterable<string>): Promise<void> {
    return Promise.all([...files].map((f) => this.get(f))).then(() => undefined)
  }
}

const shared = new WeakMap<object, SplatCollisionAssets>()

/** The cache for a URL maker (one per game or editor). */
export function collisionAssetsFor(url: (path: string) => string, warn?: (message: string) => void): SplatCollisionAssets {
  let a = shared.get(url)
  if (!a) shared.set(url, (a = new SplatCollisionAssets(fetchReader(url), warn)))
  return a
}
