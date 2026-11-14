/**
 * A terrain in memory: heights, paint weights, ground cover and scattered
 * objects, with the tiles each change touched (to save and upload only
 * those) and point queries (height, normal, slope, paint) used by brushes,
 * rules, scattering, physics and game code alike.
 *
 * Layout: samples row by row, index = z * n + x, n = resolution + 1.
 * Paint: 8 weights per sample (0..255, summing to 255), planar per layer:
 * `paint[layer * n * n + index]`. Cover: 4 densities per sample (0..255), planar.
 */
import { MAX_COVER_TYPES, MAX_LAYERS, TILE, type TerrainDoc } from './format'

export interface ScatterInstance {
  /** Scatter type id. */
  type: string
  /** Terrain-local position in meters (origin at the terrain's center). */
  x: number
  z: number
  /** Turn around the vertical axis, radians. */
  rot: number
  scale: number
}

export interface DirtyTiles {
  h: Set<number>
  p: Set<number>
  c: Set<number>
  o: Set<number>
}

export type TileKey = number
export const tileKey = (tx: number, tz: number): TileKey => tz * 4096 + tx
export const tileOf = (key: TileKey): [number, number] => [key % 4096, Math.floor(key / 4096)]

/** Integer rectangle of samples, inclusive min, exclusive max. */
export interface SampleRect {
  x0: number
  z0: number
  x1: number
  z1: number
}

export class TerrainData {
  readonly size: number
  readonly resolution: number
  /** Samples per side. */
  readonly n: number
  /** Meters between samples. */
  readonly cell: number
  readonly half: number
  readonly heights: Float32Array
  readonly paint: Uint8Array
  readonly cover: Uint8Array
  /** Objects by object tile (tiles of TILE cells, the same grid as sample tiles). */
  readonly objects = new Map<TileKey, ScatterInstance[]>()
  readonly tilesPerSide: number
  readonly dirty: DirtyTiles = { h: new Set(), p: new Set(), c: new Set(), o: new Set() }
  /** Bumped by every change (views compare it). */
  version = 0
  /** Told about every change: the samples (heights, paint, cover) or the object tile that changed. */
  readonly listeners = new Set<(kind: keyof DirtyTiles, rect: SampleRect | null, objectTile?: TileKey) => void>()

  /** `arrays`: existing samples to take over (from a worker); fresh defaults otherwise. */
  constructor(size: number, resolution: number, arrays?: { heights: Float32Array; paint: Uint8Array; cover: Uint8Array }) {
    this.size = size
    this.resolution = resolution
    this.n = resolution + 1
    this.cell = size / resolution
    this.half = size / 2
    const count = this.n * this.n
    if (arrays && arrays.heights.length === count && arrays.paint.length === count * MAX_LAYERS && arrays.cover.length === count * MAX_COVER_TYPES) {
      this.heights = arrays.heights
      this.paint = arrays.paint
      this.cover = arrays.cover
    } else {
      this.heights = new Float32Array(count)
      this.paint = new Uint8Array(count * MAX_LAYERS)
      // Layer 0 everywhere until painted.
      this.paint.fill(255, 0, count)
      this.cover = new Uint8Array(count * MAX_COVER_TYPES)
    }
    this.tilesPerSide = Math.ceil(this.n / TILE)
  }

  static forDoc(doc: Pick<TerrainDoc, 'size' | 'resolution'>): TerrainData {
    return new TerrainData(doc.size, doc.resolution)
  }

  get count(): number {
    return this.n * this.n
  }

  // --- coordinates ----------------------------------------------------------------------

  /** Terrain-local X (meters) of sample column `ix`. */
  sampleX(ix: number): number {
    return ix * this.cell - this.half
  }
  sampleZ(iz: number): number {
    return iz * this.cell - this.half
  }
  /** Fractional sample coordinate of a local position. */
  toGridX(x: number): number {
    return (x + this.half) / this.cell
  }
  toGridZ(z: number): number {
    return (z + this.half) / this.cell
  }
  inside(x: number, z: number): boolean {
    return x >= -this.half && x <= this.half && z >= -this.half && z <= this.half
  }

  /** Samples within a local-space circle's bounding box, clamped to the terrain. */
  rectAround(x: number, z: number, radius: number): SampleRect | null {
    const x0 = Math.max(0, Math.floor(this.toGridX(x - radius)))
    const z0 = Math.max(0, Math.floor(this.toGridZ(z - radius)))
    const x1 = Math.min(this.n, Math.ceil(this.toGridX(x + radius)) + 1)
    const z1 = Math.min(this.n, Math.ceil(this.toGridZ(z + radius)) + 1)
    return x1 > x0 && z1 > z0 ? { x0, z0, x1, z1 } : null
  }

  // --- queries ------------------------------------------------------------------------

  /** Height at a local position (bilinear between samples; clamped at the edges). */
  heightAt(x: number, z: number): number {
    const n = this.n
    let gx = this.toGridX(x)
    let gz = this.toGridZ(z)
    gx = Math.min(n - 1, Math.max(0, gx))
    gz = Math.min(n - 1, Math.max(0, gz))
    const ix = Math.min(n - 2, Math.floor(gx))
    const iz = Math.min(n - 2, Math.floor(gz))
    const fx = gx - ix
    const fz = gz - iz
    const h = this.heights
    const i = iz * n + ix
    // The same triangle split as the rendered mesh and the physics heightfield would be ideal; bilinear is within millimeters for smooth ground.
    const a = h[i]! + (h[i + 1]! - h[i]!) * fx
    const b = h[i + n]! + (h[i + n + 1]! - h[i + n]!) * fx
    return a + (b - a) * fz
  }

  /** Height of a sample (clamped indices). */
  sample(ix: number, iz: number): number {
    const n = this.n
    ix = ix < 0 ? 0 : ix >= n ? n - 1 : ix
    iz = iz < 0 ? 0 : iz >= n ? n - 1 : iz
    return this.heights[iz * n + ix]!
  }

  /** Unit surface normal at a local position, written into `out` ([x, y, z]). */
  normalAt(x: number, z: number, out: [number, number, number] = [0, 1, 0]): [number, number, number] {
    const e = this.cell
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z)
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e)
    const nx = -dx
    const ny = 2 * e
    const nz = -dz
    const len = Math.hypot(nx, ny, nz) || 1
    out[0] = nx / len
    out[1] = ny / len
    out[2] = nz / len
    return out
  }

  /** Normal of a sample from its neighbors (fast path for whole-grid passes). */
  sampleNormal(ix: number, iz: number, out: [number, number, number]): [number, number, number] {
    const dx = this.sample(ix + 1, iz) - this.sample(ix - 1, iz)
    const dz = this.sample(ix, iz + 1) - this.sample(ix, iz - 1)
    const ny = 2 * this.cell
    const len = Math.hypot(dx, ny, dz) || 1
    out[0] = -dx / len
    out[1] = ny / len
    out[2] = -dz / len
    return out
  }

  /** Slope in degrees at a local position (0 flat, 90 vertical). */
  slopeAt(x: number, z: number): number {
    const normal = this.normalAt(x, z, _n)
    return (Math.acos(Math.min(1, normal[1])) * 180) / Math.PI
  }

  sampleSlope(ix: number, iz: number): number {
    return (Math.acos(Math.min(1, this.sampleNormal(ix, iz, _n)[1])) * 180) / Math.PI
  }

  /** Paint weights (0..1) of every layer at a local position (nearest sample). */
  paintAt(x: number, z: number, layerCount = MAX_LAYERS): number[] {
    const ix = Math.round(Math.min(this.n - 1, Math.max(0, this.toGridX(x))))
    const iz = Math.round(Math.min(this.n - 1, Math.max(0, this.toGridZ(z))))
    const i = iz * this.n + ix
    const out: number[] = []
    for (let l = 0; l < layerCount; l++) out.push(this.paint[l * this.count + i]! / 255)
    return out
  }

  /** Index of the strongest layer at a local position. */
  dominantLayerAt(x: number, z: number, layerCount = MAX_LAYERS): number {
    const weights = this.paintAt(x, z, layerCount)
    let best = 0
    for (let l = 1; l < weights.length; l++) if (weights[l]! > weights[best]!) best = l
    return best
  }

  coverAt(x: number, z: number, channel: number): number {
    const ix = Math.round(Math.min(this.n - 1, Math.max(0, this.toGridX(x))))
    const iz = Math.round(Math.min(this.n - 1, Math.max(0, this.toGridZ(z))))
    return this.cover[channel * this.count + iz * this.n + ix]! / 255
  }

  /** Lowest and highest height. */
  heightBounds(): [number, number] {
    let min = Infinity
    let max = -Infinity
    for (const h of this.heights) {
      if (h < min) min = h
      if (h > max) max = h
    }
    return [min, max]
  }

  /**
   * First point where a ray (terrain-local) meets the ground, or null.
   * Marches in steps of half a cell and refines by bisection.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance = 10000): { distance: number; x: number; y: number; z: number } | null {
    const len = Math.hypot(dx, dy, dz)
    if (!(len > 0)) return null
    dx /= len
    dy /= len
    dz /= len
    // Clip the ray to the terrain's box.
    const [hmin, hmax] = this.cachedBounds()
    let t0 = 0
    let t1 = maxDistance
    const clip = (o: number, d: number, lo: number, hi: number): boolean => {
      if (Math.abs(d) < 1e-12) return o >= lo && o <= hi
      let a = (lo - o) / d
      let b = (hi - o) / d
      if (a > b) [a, b] = [b, a]
      t0 = Math.max(t0, a)
      t1 = Math.min(t1, b)
      return t0 <= t1
    }
    if (!clip(ox, dx, -this.half, this.half) || !clip(oz, dz, -this.half, this.half) || !clip(oy, dy, hmin - 0.01, hmax + 0.01)) return null
    const step = this.cell * 0.5
    let prevT = t0
    let prevAbove = oy + dy * t0 - this.heightAt(ox + dx * t0, oz + dz * t0)
    if (prevAbove < 0) return { distance: t0, x: ox + dx * t0, y: this.heightAt(ox + dx * t0, oz + dz * t0), z: oz + dz * t0 }
    for (let t = t0 + step; t <= t1 + step; t += step) {
      const tt = Math.min(t, t1)
      const above = oy + dy * tt - this.heightAt(ox + dx * tt, oz + dz * tt)
      if (above <= 0) {
        let a = prevT
        let b = tt
        for (let k = 0; k < 20; k++) {
          const m = (a + b) / 2
          const v = oy + dy * m - this.heightAt(ox + dx * m, oz + dz * m)
          if (v > 0) a = m
          else b = m
        }
        const x = ox + dx * b
        const z = oz + dz * b
        return { distance: b, x, y: this.heightAt(x, z), z }
      }
      prevT = tt
      prevAbove = above
      if (tt >= t1) break
    }
    return null
  }

  private boundsVersion = -1
  private bounds: [number, number] = [0, 0]
  cachedBounds(): [number, number] {
    if (this.boundsVersion !== this.version) {
      this.bounds = this.heightBounds()
      this.boundsVersion = this.version
    }
    return this.bounds
  }

  // --- changes ------------------------------------------------------------------------

  /** Marks the tiles covering a sample rectangle as changed. */
  touch(kind: keyof DirtyTiles, rect: SampleRect): void {
    const set = this.dirty[kind]
    // Heights at a tile border also change the normals of the neighbor: include one sample of margin.
    const m = kind === 'h' ? 1 : 0
    const tx0 = Math.max(0, Math.floor((rect.x0 - m) / TILE))
    const tz0 = Math.max(0, Math.floor((rect.z0 - m) / TILE))
    const tx1 = Math.min(this.tilesPerSide - 1, Math.floor((rect.x1 - 1 + m) / TILE))
    const tz1 = Math.min(this.tilesPerSide - 1, Math.floor((rect.z1 - 1 + m) / TILE))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) set.add(tileKey(tx, tz))
    this.version++
    for (const listener of this.listeners) listener(kind, rect)
  }

  /** Marks an object tile as changed (after editing `objects` directly). */
  objectsChanged(key: TileKey): void {
    this.dirty.o.add(key)
    this.version++
    for (const listener of this.listeners) listener('o', null, key)
  }

  touchAll(kind: keyof DirtyTiles): void {
    this.touch(kind, { x0: 0, z0: 0, x1: this.n, z1: this.n })
  }

  /** Object tile containing a local position. */
  objectTileAt(x: number, z: number): TileKey {
    const span = TILE * this.cell
    const tx = Math.min(this.tilesPerSide - 1, Math.max(0, Math.floor((x + this.half) / span)))
    const tz = Math.min(this.tilesPerSide - 1, Math.max(0, Math.floor((z + this.half) / span)))
    return tileKey(tx, tz)
  }

  addObject(instance: ScatterInstance): void {
    const key = this.objectTileAt(instance.x, instance.z)
    let list = this.objects.get(key)
    if (!list) this.objects.set(key, (list = []))
    list.push(instance)
    this.objectsChanged(key)
  }

  /** Objects within a circle (optionally of some types). */
  objectsNear(x: number, z: number, radius: number, types?: ReadonlySet<string>): ScatterInstance[] {
    const out: ScatterInstance[] = []
    for (const key of this.objectTilesAround(x, z, radius)) {
      for (const o of this.objects.get(key) ?? []) {
        if (types && !types.has(o.type)) continue
        if ((o.x - x) ** 2 + (o.z - z) ** 2 <= radius * radius) out.push(o)
      }
    }
    return out
  }

  /** Object tiles a circle overlaps. */
  objectTilesAround(x: number, z: number, radius: number): TileKey[] {
    const span = TILE * this.cell
    const keys: TileKey[] = []
    const tx0 = Math.max(0, Math.floor((x - radius + this.half) / span))
    const tz0 = Math.max(0, Math.floor((z - radius + this.half) / span))
    const tx1 = Math.min(this.tilesPerSide - 1, Math.floor((x + radius + this.half) / span))
    const tz1 = Math.min(this.tilesPerSide - 1, Math.floor((z + radius + this.half) / span))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) keys.push(tileKey(tx, tz))
    return keys
  }

  /** Removes objects for which `remove` returns true within a circle. Returns how many. */
  removeObjects(x: number, z: number, radius: number, remove: (o: ScatterInstance) => boolean): number {
    let count = 0
    for (const key of this.objectTilesAround(x, z, radius)) {
      const list = this.objects.get(key)
      if (!list) continue
      const kept = list.filter((o) => !((o.x - x) ** 2 + (o.z - z) ** 2 <= radius * radius && remove(o)))
      if (kept.length !== list.length) {
        count += list.length - kept.length
        this.objects.set(key, kept)
        this.objectsChanged(key)
      }
    }
    return count
  }

  objectCount(): number {
    let count = 0
    for (const list of this.objects.values()) count += list.length
    return count
  }

  /** Every object (a new array). */
  allObjects(): ScatterInstance[] {
    const out: ScatterInstance[] = []
    for (const list of this.objects.values()) out.push(...list)
    return out
  }

  /** Sample rectangle of a tile. */
  tileRect(tx: number, tz: number): SampleRect {
    return { x0: tx * TILE, z0: tz * TILE, x1: Math.min(this.n, (tx + 1) * TILE), z1: Math.min(this.n, (tz + 1) * TILE) }
  }

  /** Renormalizes the paint weights of one sample to sum to 255, keeping layer `keep` as set. */
  normalizePaint(i: number, keep = -1): void {
    const count = this.count
    const p = this.paint
    let sum = 0
    for (let l = 0; l < MAX_LAYERS; l++) sum += p[l * count + i]!
    if (sum === 255) return
    if (keep >= 0) {
      const kept = p[keep * count + i]!
      const others = sum - kept
      const want = 255 - kept
      if (others <= 0) {
        p[keep * count + i] = 255
        return
      }
      let assigned = 0
      let last = -1
      for (let l = 0; l < MAX_LAYERS; l++) {
        if (l === keep) continue
        const v = p[l * count + i]!
        if (!v) continue
        const nv = Math.floor((v * want) / others)
        p[l * count + i] = nv
        assigned += nv
        last = l
      }
      const rest = want - assigned
      if (last >= 0) p[last * count + i] = p[last * count + i]! + rest
      else p[keep * count + i] = 255
      return
    }
    if (sum === 0) {
      p[i] = 255
      return
    }
    let assigned = 0
    let top = 0
    for (let l = 0; l < MAX_LAYERS; l++) {
      const nv = Math.floor((p[l * count + i]! * 255) / sum)
      p[l * count + i] = nv
      assigned += nv
      if (nv > p[top * count + i]!) top = l
    }
    p[top * count + i] = p[top * count + i]! + (255 - assigned)
  }
}

const _n: [number, number, number] = [0, 1, 0]
