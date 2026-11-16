/**
 * Ray against a splat cloud, on the CPU: the level-of-detail tree's leaf
 * boxes are tested first, then the splats inside the leaves the ray crosses.
 * A splat counts as hit when the ray passes within 1.5 of its largest
 * standard deviations of its centre and it is reasonably opaque, so clicks
 * land on what you see, not on faint haze or floaters. Distance is measured
 * to the point on the ray nearest the centre.
 */
import { Box3, Matrix4, Ray, Vector3 } from 'three'
import { LOD_NODE_STRIDE } from '@shared/splat/lod'

export function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const f = h & 0x3ff
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024)
  if (e === 31) return f ? NaN : s * Infinity
  return s * Math.pow(2, e - 15) * (1 + f / 1024)
}

export interface PickData {
  packed: Uint32Array
  nodes: Float32Array
  nodeCount: number
}

export interface SplatHit {
  /** Splat index in the packed data. */
  index: number
  /** Distance along the world ray. */
  distance: number
  point: Vector3
}

const _local = new Ray()
const _inv = new Matrix4()
const _box = new Box3()
const _p = new Vector3()
const _hit = new Vector3()

/**
 * Nearest splat the world ray hits. `matrix` is file frame -> world.
 * `minAlpha` (0..1) ignores fainter splats.
 */
export function raySplats(data: PickData, matrix: Matrix4, ray: Ray, minAlpha = 0.25, maxTests = 2_000_000): SplatHit | null {
  _inv.copy(matrix).invert()
  _local.copy(ray).applyMatrix4(_inv)
  _local.direction.normalize()
  const f = new Float32Array(data.packed.buffer, data.packed.byteOffset, data.packed.length)
  const u = data.packed
  let best = Infinity
  let bestIndex = -1
  let tests = 0
  const stack = [0]
  while (stack.length && tests < maxTests) {
    const node = stack.pop()!
    const b = node * LOD_NODE_STRIDE
    const n = data.nodes
    _box.min.set(n[b + 4]!, n[b + 5]!, n[b + 6]!)
    _box.max.set(n[b + 7]!, n[b + 8]!, n[b + 9]!)
    const enter = _local.intersectBox(_box, _hit)
    if (!enter) continue
    if (_hit.distanceTo(_local.origin) > best) continue
    const childCount = n[b + 3]!
    if (childCount > 0) {
      const first = n[b + 2]!
      for (let c = first; c < first + childCount; c++) stack.push(c)
      continue
    }
    const start = n[b]!, count = n[b + 1]!
    for (let i = start; i < start + count; i++) {
      tests++
      const o = i * 8
      const alpha = (u[o + 3]! >>> 24) / 255
      if (alpha < minAlpha) continue
      _p.set(f[o]!, f[o + 1]!, f[o + 2]!)
      const sx = halfToFloat(u[o + 4]! & 0xffff), sy = halfToFloat(u[o + 4]! >>> 16), sz = halfToFloat(u[o + 5]! & 0xffff)
      const r = 1.5 * Math.max(sx, sy, sz)
      const t = _p.sub(_local.origin).dot(_local.direction)
      if (t < 0 || t > best) continue
      const d2 = _p.lengthSq() - t * t
      if (d2 > r * r) continue
      best = t
      bestIndex = i
    }
  }
  if (bestIndex < 0) return null
  const point = _local.at(best, new Vector3()).applyMatrix4(matrix)
  return { index: bestIndex, distance: point.distanceTo(ray.origin), point }
}
