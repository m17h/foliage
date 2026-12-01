import { describe, expect, it } from 'vitest'
import { findFloor, levelingMatrix } from './floor'
import { buildCollision } from './build'
import { TriangleBVH } from './bvh'
import { CloudBuilder, hillHeight, hillside, room, stairs, statue } from './synthetic'
import { transformCloud } from '../data'
import { surfaceNets } from './mesh'
import { simplifyMesh } from './simplify'
import { close, removeSmallParts } from './grid'

/** Column-major rotation about X by `deg`. */
function rotX(deg: number): number[] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
}

function rotZ(deg: number): number[] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

function merged(result: ReturnType<typeof buildCollision>, which: 'player' | 'camera' = 'player'): TriangleBVH {
  const chunks = result[which]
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
    for (let i = 0; i < c.indices.length; i++) idx[oi + i] = c.indices[i]! + ov / 3
    ov += c.positions.length
    oi += c.indices.length
  }
  return new TriangleBVH(pos, idx)
}

describe('floor and up', () => {
  it('finds the floor of a room standing up', () => {
    const { cloud } = room({ spacing: 0.08 })
    const f = findFloor(cloud)!
    expect(f.up[1]).toBeGreaterThan(0.999)
    expect(Math.abs(f.height)).toBeLessThan(0.02)
    expect(f.tilt).toBeLessThan(1)
    // The table top is a level about 0.75 m up.
    expect(f.levels.some((l) => Math.abs(l.height - 0.78) < 0.08)).toBe(true)
  })

  it('takes the word of the user for up (a room lying on its side)', () => {
    const { cloud } = room({ spacing: 0.08 })
    const f = findFloor(transformCloud(cloud, rotX(90)), null, { up: [0, 0, 1] })!
    expect(f.up[2]).toBeGreaterThan(0.999)
    expect(Math.abs(f.height)).toBeLessThan(0.03)
  })

  it('finds up in a room upside down and tilted', () => {
    const { cloud } = room({ spacing: 0.08 })
    for (const [m, expected] of [
      [rotX(180), [0, -1, 0]],
      [rotZ(7), [-Math.sin((7 * Math.PI) / 180), Math.cos((7 * Math.PI) / 180), 0]],
    ] as const) {
      const turned = transformCloud(cloud, m)
      const f = findFloor(turned)!
      const d = f.up[0] * expected[0] + f.up[1] * expected[1] + f.up[2] * expected[2]
      expect(d).toBeGreaterThan(0.998)
    }
  })

  it('works through a frame (the scene coordinate fix) without touching the file', () => {
    const { cloud } = room({ spacing: 0.08 })
    const turned = transformCloud(cloud, rotX(-90))
    // The frame undoes the turn: up is +Y again in the framed space.
    const f = findFloor(turned, rotX(90))!
    expect(f.up[1]).toBeGreaterThan(0.998)
  })

  it('finds the ground of a hillside under a sky', () => {
    const { cloud } = hillside({ spacing: 0.2 })
    const f = findFloor(cloud)!
    expect(f.up[1]).toBeGreaterThan(0.97)
  })

  it('makes a leveling matrix that puts the floor flat at y = 0', () => {
    const { cloud } = room({ spacing: 0.08 })
    const tilted = transformCloud(cloud, [...rotZ(9).slice(0, 12), 0.5, 1.3, -0.2, 1])
    const f = findFloor(tilted)!
    const level = transformCloud(tilted, levelingMatrix(f))
    const again = findFloor(level)!
    expect(again.up[1]).toBeGreaterThan(0.9999)
    expect(Math.abs(again.height)).toBeLessThan(0.02)
  })
})

describe('grid operations', () => {
  it('closes small holes and removes specks', () => {
    const g = { nx: 20, ny: 20, nz: 20 }
    const s = new Uint8Array(8000)
    // A wall at z = 10 with a 2-voxel hole, and a speck.
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (!(x >= 9 && x <= 10 && y >= 9 && y <= 10)) s[x + 20 * (y + 20 * 10)] = 1
    s[3 + 20 * (3 + 20 * 3)] = 1
    const c = close(s, g, 1)
    expect(c[9 + 20 * (9 + 20 * 10)]).toBe(1)
    removeSmallParts(c, g, 5)
    expect(c[3 + 20 * (3 + 20 * 3)]).toBe(0)
  })

  it('removes parts that fit in a small box (floaters), keeps big ones and ones that reach the grid face', () => {
    const g = { nx: 30, ny: 30, nz: 30 }
    const s = new Uint8Array(27000)
    const fill = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) s[x + 30 * (y + 30 * z)] = 1
    }
    fill(0, 0, 0, 29, 1, 29) // a floor
    fill(10, 10, 10, 14, 14, 14) // a 5-cell blob in mid-air (125 cells)
    fill(20, 10, 3, 27, 10, 3) // a thin rod 8 cells long
    fill(26, 20, 20, 29, 23, 23) // a blob touching the +X face
    const at = (x: number, y: number, z: number) => s[x + 30 * (y + 30 * z)]
    removeSmallParts(s, g, 5, 1, 6)
    expect(at(12, 12, 12)).toBe(0)
    expect(at(5, 0, 5)).toBe(1)
    expect(at(24, 10, 3)).toBe(1)
    expect(at(28, 21, 21)).toBe(1)
  })

  it('surface nets of a sphere field lie on the sphere; simplification keeps them there', () => {
    const n = 40, h = 0.05, R = 0.7
    const f = new Float32Array(n * n * n)
    const o = -((n - 1) * h) / 2
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const d = Math.hypot(o + x * h, o + y * h, o + z * h)
      f[x + n * (y + n * z)] = Math.max(0, Math.min(1, 0.5 - (d - R) / h))
    }
    const mesh = surfaceNets(f, { nx: n, ny: n, nz: n, h, origin: [o, o, o] })
    const err = (m: { positions: Float32Array }) => {
      let e = 0
      for (let i = 0; i < m.positions.length; i += 3) e = Math.max(e, Math.abs(Math.hypot(m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!) - R))
      return e
    }
    expect(err(mesh)).toBeLessThan(h * 0.3)
    const simple = simplifyMesh(mesh, { maxError: 0.02 })
    expect(simple.indices.length).toBeLessThan(mesh.indices.length / 2)
    expect(err(simple)).toBeLessThan(0.03)
    // Closed: every edge has two faces.
    const edges = new Map<string, number>()
    for (let i = 0; i < simple.indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const a = simple.indices[i + k]!, b = simple.indices[i + ((k + 1) % 3)]!
      const key = a < b ? `${a},${b}` : `${b},${a}`
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
    expect([...edges.values()].every((c) => c === 2)).toBe(true)
    // Facing out.
    let out = 0
    for (let i = 0; i < simple.indices.length; i += 3) {
      const p = [0, 1, 2].map((k) => simple.indices[i + k]! * 3)
      const P = (j: number, a: number) => simple.positions[p[j]! + a]!
      const ux = P(1, 0) - P(0, 0), uy = P(1, 1) - P(0, 1), uz = P(1, 2) - P(0, 2)
      const vx = P(2, 0) - P(0, 0), vy = P(2, 1) - P(0, 1), vz = P(2, 2) - P(0, 2)
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      if (nx * P(0, 0) + ny * P(0, 1) + nz * P(0, 2) > 0) out++
    }
    expect(out / (simple.indices.length / 3)).toBeGreaterThan(0.98)
  })
})

describe('collision from a splat', () => {
  it('a room: floor, walls, table; floaters gone; small', () => {
    const { cloud, shape } = room({ spacing: 0.05 })
    const r = buildCollision(cloud)
    const bvh = merged(r)
    // Floor under the middle of free space, at y = 0 (within a voxel).
    for (const [x, z] of [[2, 1.5], [-2, -1.5], [2.3, -1.8], [-1.5, 1.8]] as const) {
      const hit = bvh.groundBelow(x, 1.5, z, 5)
      expect(hit).not.toBeNull()
      expect(Math.abs(hit!.point[1])).toBeLessThan(0.025)
      expect(hit!.normal[1]).toBeGreaterThan(0.95)
    }
    // The table top.
    const top = bvh.groundBelow(0.1, 1.5, 0.05, 5)!
    expect(Math.abs(top.point[1] - shape.table!.max[1])).toBeLessThan(0.06)
    // Walls: a ray from the middle toward each wall stops at it.
    for (const [dx, dz, d] of [[1, 0, shape.width / 2], [-1, 0, shape.width / 2], [0, 1, shape.depth / 2], [0, -1, shape.depth / 2]] as const) {
      const hit = bvh.raycast(0, 1.3, 1.2 * Math.sign(dz || 0) * 0, dx, 0, dz, 10)
      expect(hit).not.toBeNull()
      expect(Math.abs(hit!.distance - d)).toBeLessThan(0.07)
    }
    // No floater survives: rays across the room at many heights hit nothing before the far wall.
    let blocked = 0
    for (let i = 0; i < 40; i++) {
      const y = 1.0 + (i % 8) * 0.15
      const z = -2 + Math.floor(i / 8) * 1.0
      const hit = bvh.raycast(-2.9, y, z, 1, 0, 0, 10)
      if (hit && hit.distance < shape.width - 0.2 && !(Math.abs(z) < 0.5 && y < 0.85)) blocked++
    }
    expect(blocked).toBe(0)
    expect(r.stats.floaters).toBeGreaterThan(100)
    expect(r.stats.triangles).toBeLessThan(25000)
    expect(r.stats.cameraTriangles).toBeLessThan(r.stats.triangles)
    expect(r.floor!.up[1]).toBeGreaterThan(0.999)
    expect(r.probes).not.toBeNull()
  }, 60000)

  it('a trained-looking room (fuzzy floor, haze, sunk patches) in a tilted frame: level and flat to walk on', () => {
    const { cloud } = room({ spacing: 0.05, trained: { fuzz: 0.12, sunk: 0.25 }, table: false, floaters: 0, fog: 0 })
    const tilted = transformCloud(cloud, rotZ(4))
    const f = findFloor(tilted)!
    expect(Math.abs(f.tilt - 4)).toBeLessThan(0.3)
    expect(f.planar).toBe(true)
    const level = transformCloud(tilted, levelingMatrix(f))
    const r = buildCollision(level)
    const bvh = merged(r)
    const errs: number[] = []
    for (let x = -2.6; x <= 2.6; x += 0.2) for (let z = -2.1; z <= 2.1; z += 0.2) {
      const hit = bvh.groundBelow(x, 1.2, z, 3)
      expect(hit).not.toBeNull()
      errs.push(Math.abs(hit!.point[1]))
    }
    errs.sort((a, b) => a - b)
    // Over the sunk patches too: the floor is one plane.
    expect(errs[Math.floor(errs.length * 0.9)]!).toBeLessThan(0.03)
    expect(errs[errs.length - 1]!).toBeLessThan(0.12)
  }, 60000)

  it('stairs are walkable: each tread is found at its height', () => {
    const { cloud, shape } = stairs()
    const r = buildCollision(cloud)
    const bvh = merged(r)
    for (let i = 0; i < shape.steps; i++) {
      const x = shape.x0 + (i + 0.5) * shape.run
      const hit = bvh.groundBelow(x, 3, 0, 5)!
      expect(Math.abs(hit.point[1] - (i + 1) * shape.rise)).toBeLessThan(0.03)
    }
  }, 60000)

  it('a hillside: the ground follows the hill; the sky is not solid', () => {
    const { cloud } = hillside({ spacing: 0.15, size: 24 })
    const r = buildCollision(cloud)
    const bvh = merged(r)
    let worst = 0
    for (let i = 0; i < 50; i++) {
      const x = -9 + (i % 10) * 2, z = -9 + Math.floor(i / 10) * 4
      const hit = bvh.groundBelow(x, 20, z, 40)!
      expect(hit).not.toBeNull()
      worst = Math.max(worst, Math.abs(hit.point[1] - hillHeight(x, z)))
    }
    expect(worst).toBeLessThan(r.stats.voxel * 0.6)
  }, 60000)

  it('a statue: a closed shape on its pedestal', () => {
    const r = buildCollision(statue())
    const bvh = merged(r)
    const top = bvh.groundBelow(0, 3, 0, 5)!
    expect(Math.abs(top.point[1] - 1.6)).toBeLessThan(0.06)
  }, 60000)

  it('no floater is left in mid-air where characters walk (not even half of one at a chunk edge)', () => {
    // Detached pieces of the walking mesh under 0.6 m that sit between knee and head height. These blocked
    // a doorway once: a speck thickened as if it were a floor grew big enough to stay, and chunks kept
    // the half of a floater that reached their overlap.
    const midAir = (r: ReturnType<typeof buildCollision>): string[] => {
      const out: string[] = []
      for (const c of r.player) {
        const P = c.positions, I = c.indices
        const parent = Int32Array.from({ length: P.length / 3 }, (_, i) => i)
        const find = (a: number): number => {
          while (parent[a] !== a) a = parent[a] = parent[parent[a]!]!
          return a
        }
        for (let k = 0; k < I.length; k += 3) {
          const a = find(I[k]!)
          parent[find(I[k + 1]!)] = a
          parent[find(I[k + 2]!)] = a
        }
        const boxes = new Map<number, number[]>()
        for (let v = 0; v < P.length / 3; v++) {
          const root = find(v)
          const b = boxes.get(root) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
          for (let a = 0; a < 3; a++) {
            b[a] = Math.min(b[a]!, P[v * 3 + a]!)
            b[a + 3] = Math.max(b[a + 3]!, P[v * 3 + a]!)
          }
          boxes.set(root, b)
        }
        for (const b of boxes.values()) {
          if (Math.max(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!) < 0.6 && b[1]! > 0.25 && b[4]! < 2.4) out.push(b.map((n) => n.toFixed(2)).join(','))
        }
      }
      return out
    }
    for (const options of [{ spacing: 0.06, partition: true, table: false }, { spacing: 0.06, partition: true, table: false, seed: 3 }, { spacing: 0.05, seed: 11 }]) {
      const r = buildCollision(room(options).cloud)
      expect(midAir(r), JSON.stringify(options)).toEqual([])
      // Still a room: the floor and the partition are there.
      const bvh = merged(r)
      expect(Math.abs(bvh.groundBelow(1.5, 1.5, 1.9, 5)!.point[1])).toBeLessThan(0.03)
      if (options.partition) expect(bvh.raycast(-1, 1.2, -1, 1, 0, 0, 3)!.distance).toBeLessThan(1)
    }
  }, 120000)

  it('a capture of one small thing keeps it (floaters are only small next to a bigger scene)', () => {
    const b = new CloudBuilder(5)
    b.box([-0.15, 0, -0.15], [0.15, 0.3, 0.15], 0.02, () => [0.7, 0.6, 0.5])
    const r = buildCollision(b.build())
    expect(r.stats.triangles).toBeGreaterThan(20)
    expect(merged(r).groundBelow(0, 1, 0, 3)).not.toBeNull()
  }, 60000)
})

describe('collision files, frames and light', () => {
  it('the files round-trip; a later change of the fix only moves the collision', async () => {
    const { makeCollisionFiles, relativeFix } = await import('./make')
    const { CollisionSettingsSchema, decodeCollisionBin, parseCollisionFile, serializeCollisionFile, transformChunk } = await import('./format')
    const { splatFixMatrix } = await import('../component')
    const { cloud } = room({ spacing: 0.08 })
    const fix = splatFixMatrix({ fix: { scale: 1, offset: [0, 0, 0] } })
    const made = makeCollisionFiles(cloud, { fix, settings: CollisionSettingsSchema.parse({}), editsKey: 'k1', binName: 'room.collision.bin' })
    const parsed = parseCollisionFile(serializeCollisionFile(made.json))
    expect('file' in parsed).toBe(true)
    const file = (parsed as { file: typeof made.json }).file
    expect(file.built?.edits).toBe('k1')
    const meshes = decodeCollisionBin(made.bin)
    expect(meshes.player.length).toBe(made.result.player.length)
    expect(meshes.probeSH?.length).toBe(made.result.probes!.sh.length)
    // Scaled x2 and moved up 1 m afterwards: the floor follows without a rebuild.
    const later = splatFixMatrix({ fix: { scale: 2, offset: [0, 1, 0] } })
    const rel = relativeFix(later, file.built!.fix)
    const moved = meshes.player.map((c) => transformChunk(c, rel))
    const bvh = merged({ ...made.result, player: moved })
    const hit = bvh.groundBelow(3, 5, 2, 10)!
    expect(Math.abs(hit.point[1] - 1)).toBeLessThan(0.05)
    expect(parseCollisionFile('{"format":"foliage.splat-collision","settings":{"detail":7}}')).toHaveProperty('error')
  }, 60000)

  it('light probes see a bright window as the strongest light, and a dim room as dim', async () => {
    const { probeAt, dominantLight } = await import('./probes')
    const bright = buildCollision(room({ spacing: 0.06, brightness: 1, window: true }).cloud)
    const dim = buildCollision(room({ spacing: 0.06, brightness: 0.2, window: true }).cloud)
    const a = new Float32Array(27), b = new Float32Array(27)
    probeAt(bright.probes!, 1.5, 1.2, 0, a)
    probeAt(dim.probes!, 1.5, 1.2, 0, b)
    // The window is on the +X wall: light comes from +X.
    const d = dominantLight(a)
    expect(d.direction[0]).toBeGreaterThan(0.25)
    expect(Math.abs(d.direction[0])).toBeGreaterThan(Math.abs(d.direction[2]) * 2)
    // Overall light (the first coefficient) much lower in the dim room.
    expect(b[1]! / a[1]!).toBeLessThan(0.35)
    // Warm wood and plaster: more red than blue.
    expect(a[0]!).toBeGreaterThan(a[2]!)
  }, 60000)
})
