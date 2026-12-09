/**
 * The shape of one beam (`beam` parts: lasers, lightning, loot beams,
 * tethers): its points from the object to the target, jagged sideways and
 * forked, as pure math (no three.js) so it is unit tested and the same in
 * every view. A beam's jagged shape comes from its seed and a key that
 * changes `rejag` times a second, so it flickers like lightning yet a moment
 * always looks the same (scrubbing, contact sheets).
 *
 * Layout of the points: the main line (segments + 1 points, from the object
 * to the target), then each fork (`branchPoints` points from where it leaves
 * the main line). Per point: its position, how far along the beam it is
 * (0 at the object, 1 at the target; for width and color along it) and its
 * taper (1 on the main line, narrowing to 0 at a fork's tip; 0 where the beam
 * has not grown to yet).
 */
import type { Beam } from '@shared/effects/format'

export interface BeamLayout {
  /** Points on the main line. */
  main: number
  /** Forks and points per fork. */
  branches: number
  branchPoints: number
  /** All points. */
  total: number
}

export function beamLayout(beam: Pick<Beam, 'segments' | 'branches'>): BeamLayout {
  const main = beam.segments + 1
  const branches = beam.branches?.count ?? 0
  const branchPoints = branches ? Math.max(3, Math.ceil(beam.segments / 2) + 1) : 0
  return { main, branches, branchPoints, total: main + branches * branchPoints }
}

/** A number 0..1 from three integers, the same every time (no state). */
export function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

/** The key of a beam's jagged shape `lived` seconds into its life: changes `rejag` times a second (0: one shape for its life). */
export function jagKey(lived: number, rejag: number): number {
  return rejag > 0 ? Math.floor(lived * rejag + 1e-6) : 0
}

const _walk = new Float64Array(66)
const _walkB = new Float64Array(66)

/**
 * A random walk that starts and ends at 0 (a Brownian bridge) over n steps, scaled so its largest
 * swing is 1: lightning's bends, fixed at both ends.
 */
function bridge(n: number, seed: number, key: number, salt: number, out: Float64Array): void {
  out[0] = 0
  for (let i = 1; i <= n; i++) out[i] = out[i - 1]! + (hash3(seed, key * 131 + salt, i) * 2 - 1)
  const end = out[n]!
  let peak = 0
  for (let i = 0; i <= n; i++) {
    out[i] = out[i]! - (end * i) / n
    peak = Math.max(peak, Math.abs(out[i]!))
  }
  const k = peak > 1e-9 ? 1 / peak : 0
  for (let i = 0; i <= n; i++) out[i] = out[i]! * k
}

/**
 * Writes the points of one beam from `from` to `to` (world or local, the same space).
 * `seed`: the beam's own (an integer); `key`: its jag key (`jagKey`); `reach` 0..1: how far it has
 * grown toward the target. `pos` takes 3 floats a point, `along` and `taper` one each.
 */
export function beamPoints(
  beam: Pick<Beam, 'segments' | 'jag' | 'branches'>,
  seed: number,
  key: number,
  from: ArrayLike<number>,
  to: ArrayLike<number>,
  reach: number,
  scale: number,
  pos: Float32Array,
  along: Float32Array,
  taper: Float32Array,
  offset = 0,
): BeamLayout {
  const layout = beamLayout(beam)
  const n = beam.segments
  const fx = from[0]!, fy = from[1]!, fz = from[2]!
  let dx = to[0]! - fx, dy = to[1]! - fy, dz = to[2]! - fz
  const length = Math.hypot(dx, dy, dz)
  if (length > 1e-9) {
    dx /= length
    dy /= length
    dz /= length
  } else {
    dx = 0
    dy = 1
    dz = 0
  }
  // Sideways: first across in the picture's plane (X/Y, what a 2D camera sees), then the third way (depth).
  let ax = dy, ay = -dx, az = 0
  let al = Math.hypot(ax, ay, az)
  if (al < 1e-4) {
    // Along Z: across is X.
    ax = 1
    ay = 0
    az = 0
    al = 1
  }
  ax /= al
  ay /= al
  az /= al
  const bx = dy * az - dz * ay, by = dz * ax - dx * az, bz = dx * ay - dy * ax
  const jag = beam.jag * scale
  const grown = Math.max(0, Math.min(1, reach))
  const walkA = _walk
  const walkB = _walkB
  if (jag > 0) {
    bridge(n, seed, key, 1, walkA)
    bridge(n, seed, key, 2, walkB)
  } else {
    walkA.fill(0, 0, n + 1)
  }
  // The main line.
  for (let i = 0; i <= n; i++) {
    let t = i / n
    const shown = t <= grown + 1e-9
    // Not grown that far yet: the point waits at the growing tip (no width there).
    if (!shown) t = grown
    const k = Math.round(t * n * 1e6) / 1e6
    const i0 = Math.min(n, Math.floor(k))
    const f = k - i0
    const a = jag > 0 ? walkA[i0]! + (walkA[Math.min(n, i0 + 1)]! - walkA[i0]!) * f : 0
    const b = jag > 0 ? walkB[i0]! + (walkB[Math.min(n, i0 + 1)]! - walkB[i0]!) * f : 0
    const o = (offset + i) * 3
    pos[o] = fx + dx * length * t + (ax * a + bx * b) * jag
    pos[o + 1] = fy + dy * length * t + (ay * a + by * b) * jag
    pos[o + 2] = fz + dz * length * t + (az * a + bz * b) * jag
    along[offset + i] = t
    taper[offset + i] = shown ? 1 : 0
  }
  // Forks: from a point of the main line, turned away from it, jagged on their own and narrowing to their tips.
  const branches = beam.branches
  if (branches && layout.branches) {
    const m = layout.branchPoints - 1
    for (let b = 0; b < layout.branches; b++) {
      const r1 = hash3(seed, key * 131 + 7, b * 5 + 1)
      const r2 = hash3(seed, key * 131 + 7, b * 5 + 2)
      const r3 = hash3(seed, key * 131 + 7, b * 5 + 3)
      const r4 = hash3(seed, key * 131 + 7, b * 5 + 4)
      // Where it leaves the main line (not at the very ends).
      const at = Math.max(1, Math.min(n - 1, Math.round((0.12 + r1 * 0.62) * n)))
      const t0 = at / n
      const so = (offset + at) * 3
      const sx = pos[so]!, sy = pos[so + 1]!, sz = pos[so + 2]!
      // Turned by the spread, mostly within the picture's plane (a 2D camera sees it), a little the third way.
      const angle = ((branches.spread * (0.55 + r2 * 0.45)) * Math.PI) / 180 * (r3 < 0.5 ? -1 : 1)
      const tilt = (r4 - 0.5) * 0.8
      const c = Math.cos(angle), s = Math.sin(angle)
      const ct = Math.cos(tilt), st = Math.sin(tilt)
      const ux = ax * ct + bx * st, uy = ay * ct + by * st, uz = az * ct + bz * st
      const ex = dx * c + ux * s, ey = dy * c + uy * s, ez = dz * c + uz * s
      // Across the fork (for its own bends).
      const qx = ey * uz - ez * uy, qy = ez * ux - ex * uz, qz = ex * uy - ey * ux
      const len = branches.length * length * (0.6 + 0.4 * hash3(seed, key * 131 + 9, b))
      const bjag = jag * 0.6
      // How much of it has grown: it starts when the main line passes its root.
      const grownB = grown >= 1 ? 1 : Math.max(0, Math.min(1, (grown - t0) / Math.max(1e-3, branches.length)))
      let walk = 0
      for (let j = 0; j <= m; j++) {
        const tb = j / m
        if (j > 0) walk += hash3(seed, key * 131 + 11 + b, j) * 2 - 1
        const shown = tb <= grownB + 1e-9
        const u = shown ? tb : grownB
        const w = (walk / Math.sqrt(m)) * bjag * (j > 0 ? 1 : 0)
        const o = (offset + layout.main + b * layout.branchPoints + j) * 3
        pos[o] = sx + ex * len * u + qx * w
        pos[o + 1] = sy + ey * len * u + qy * w
        pos[o + 2] = sz + ez * len * u + qz * w
        along[offset + layout.main + b * layout.branchPoints + j] = Math.min(1, t0 + (tb * len) / Math.max(1e-6, length))
        taper[offset + layout.main + b * layout.branchPoints + j] = shown && grownB > 0 ? 0.65 * (1 - tb) : 0
      }
    }
  }
  return layout
}
