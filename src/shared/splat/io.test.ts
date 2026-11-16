import { describe, expect, it } from 'vitest'
import { gzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import {
  SH_C0,
  assertCloud,
  cloneCloud,
  cloudBounds,
  concatClouds,
  createCloud,
  cropCloud,
  getSplat,
  robustBounds,
  setSplat,
  shCoeffCount,
  subsetCloud,
  transformCloud,
  withoutSH,
  type SplatCloud,
} from './data'
import { SplatFileError, detectSplatFormat, isSplatFileName, readSplat, readSplatWithInfo, writeSplat } from './io'
import { rng, splatRoom, splatStatue, splatField } from './synthetic'
import { baseCentreOffset, mat4Apply, splatFixMatrix, SplatComponentSchema, withTurnOrScale, type SplatFix } from './component'
import { withEntityValue } from '../sliders/address'
import type { Entity } from '../scene'

function sample(count = 50, shDegree = 0, seed = 7): SplatCloud {
  const r = rng(seed)
  const c = createCloud(count, shDegree)
  for (let i = 0; i < count; i++) {
    const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5]
    const l = Math.hypot(...q)
    setSplat(c, i, {
      position: [(r() - 0.5) * 20, (r() - 0.5) * 6, (r() - 0.5) * 20],
      scale: [0.01 + r() * 0.3, 0.01 + r() * 0.3, 0.005 + r() * 0.05],
      rotation: [q[0]! / l, q[1]! / l, q[2]! / l, q[3]! / l],
      color: [0.1 + r() * 0.8, 0.1 + r() * 0.8, 0.1 + r() * 0.8],
      opacity: 0.05 + r() * 0.9,
    })
  }
  if (c.sh) for (let i = 0; i < c.sh.coeffs.length; i++) c.sh.coeffs[i] = (r() - 0.5) * 0.8
  return c
}

/** Quaternions q and -q are the same rotation. */
function sameRotation(a: ArrayLike<number>, b: ArrayLike<number>, tol: number) {
  const dot = Math.abs(a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!)
  expect(dot).toBeGreaterThan(1 - tol)
}

function expectClose(a: SplatCloud, b: SplatCloud, tol: { pos: number; scaleRel: number; color: number; alpha: number; rot: number; sh?: number }) {
  expect(b.count).toBe(a.count)
  for (let i = 0; i < a.count; i++) {
    const x = getSplat(a, i), y = getSplat(b, i)
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(x.position[k]! - y.position[k]!)).toBeLessThanOrEqual(tol.pos)
      expect(Math.abs(Math.log(x.scale[k]! / y.scale[k]!))).toBeLessThanOrEqual(tol.scaleRel)
      expect(Math.abs(x.color[k]! - y.color[k]!)).toBeLessThanOrEqual(tol.color)
    }
    expect(Math.abs(x.opacity - y.opacity)).toBeLessThanOrEqual(tol.alpha)
    sameRotation(x.rotation, y.rotation, tol.rot)
  }
  if (tol.sh !== undefined && a.sh) {
    expect(b.sh?.degree).toBe(a.sh.degree)
    for (let i = 0; i < a.sh.coeffs.length; i++) expect(Math.abs(a.sh.coeffs[i]! - b.sh!.coeffs[i]!)).toBeLessThanOrEqual(tol.sh)
  }
}

describe('PLY', () => {
  it('round-trips exactly, with and without higher-order colour', () => {
    for (const deg of [0, 1, 2, 3]) {
      const c = sample(40, deg)
      const bytes = writeSplat(c, 'ply')
      const back = readSplat(bytes, 'a.ply')
      assertCloud(back)
      expectClose(c, back, { pos: 1e-6, scaleRel: 1e-5, color: 1e-5, alpha: 1e-5, rot: 1e-6, sh: 1e-6 })
      if (deg === 0) expect(back.sh).toBeUndefined()
    }
  })

  it('reads the 3DGS layout: w-first rotation, log scale, logit opacity, channel-major f_rest', () => {
    const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', ...Array.from({ length: 9 }, (_, k) => `f_rest_${k}`), 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']
    const head = `ply\nformat binary_little_endian 1.0\nelement vertex 1\n${props.map((p) => `property float ${p}\n`).join('')}end_header\n`
    const h = new TextEncoder().encode(head)
    const out = new Uint8Array(h.length + props.length * 4)
    out.set(h)
    const dv = new DataView(out.buffer, h.length)
    const v = [1, 2, 3, 0, 1, -1, /* rest r */ 0.1, 0.2, 0.3, /* g */ 0.4, 0.5, 0.6, /* b */ 0.7, 0.8, 0.9, 0, Math.log(0.5), Math.log(0.25), Math.log(2), 2, 0, 0, 0]
    v.forEach((x, i) => dv.setFloat32(i * 4, x, true))
    const c = readSplat(out, 'x.ply')
    const s = getSplat(c, 0)
    expect(s.position).toEqual([1, 2, 3])
    expect(s.scale[0]).toBeCloseTo(0.5)
    expect(s.scale[1]).toBeCloseTo(0.25)
    expect(s.scale[2]).toBeCloseTo(2)
    expect(s.opacity).toBeCloseTo(0.5)
    expect(s.rotation).toEqual([0, 0, 0, 1]) // w=2 normalised, stored last
    expect(s.color[0]).toBeCloseTo(0.5)
    expect(s.color[1]).toBeCloseTo(0.5 + SH_C0)
    expect(c.sh?.degree).toBe(1)
    // coefficient 0: r g b = 0.1 0.4 0.7
    expect(Array.from(c.sh!.coeffs.slice(0, 3)).map((x) => +x.toFixed(4))).toEqual([0.1, 0.4, 0.7])
    expect(+c.sh!.coeffs[3]!.toFixed(4)).toBe(0.2)
  })

  it('reads ASCII and big-endian files and plain point clouds', () => {
    const ascii = new TextEncoder().encode(
      'ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n0 0 0 255 0 0\n1 1 1 0 255 0\n',
    )
    const c = readSplat(ascii, 'points.ply')
    expect(c.count).toBe(2)
    expect(getSplat(c, 0).color).toEqual([1, 0, 0])
    expect(getSplat(c, 1).position).toEqual([1, 1, 1])
    expect(c.scales[0]).toBeGreaterThan(0)

    const head = new TextEncoder().encode('ply\nformat binary_big_endian 1.0\nelement vertex 1\nproperty double x\nproperty double y\nproperty double z\nend_header\n')
    const be = new Uint8Array(head.length + 24)
    be.set(head)
    const dv = new DataView(be.buffer, head.length)
    dv.setFloat64(0, 1.5, false); dv.setFloat64(8, -2, false); dv.setFloat64(16, 3.25, false)
    expect(getSplat(readSplat(be, 'be.ply'), 0).position).toEqual([1.5, -2, 3.25])
  })

  it('skipSH drops higher-order colour', () => {
    const back = readSplat(writeSplat(sample(5, 3), 'ply'), 'a.ply', { skipSH: true })
    expect(back.sh).toBeUndefined()
  })

  it('says clearly what is wrong with a bad file', () => {
    const good = writeSplat(sample(10), 'ply')
    expect(() => readSplat(good.subarray(0, good.length - 7), 'cut.ply')).toThrow(/cut short/)
    expect(() => readSplat(new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\n'), 'nohead.ply')).toThrow(/end_header/)
    const mesh = new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n')
    expect(() => readSplat(mesh, 'mesh.ply')).toThrow(/mesh/)
    expect(() => readSplat(new Uint8Array(0), 'empty.ply')).toThrow(/empty/)
    expect(() => readSplat(new TextEncoder().encode('hello'), 'notes.txt')).toThrow(SplatFileError)
    expect(() => readSplat(new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex -4\nend_header\n'), 'neg.ply')).toThrow(/not a valid count/)
  })
})

describe('SPZ', () => {
  it('round-trips within its quantisation', () => {
    for (const deg of [0, 1, 3]) {
      const c = sample(60, deg)
      const bytes = writeSplat(c, 'spz')
      expect(detectSplatFormat(bytes, 'whatever.bin')).toBe('spz')
      const { cloud: back, info } = readSplatWithInfo(bytes, 'a.spz')
      expect(info.upHint).toBe('unknown')
      // 12 fractional bits = 0.25 mm; scale bytes = 1/16 in log; colour/alpha bytes; rotation 9-bit smallest three.
      expectClose(c, back, { pos: 2.5e-4, scaleRel: 1 / 32 + 1e-6, color: 0.01, alpha: 1 / 255, rot: 2e-5, sh: 1 / 128 })
    }
  })

  it('is much smaller than PLY', () => {
    const c = splatStatue({ spacing: 0.05 })
    expect(writeSplat(c, 'spz').length).toBeLessThan(writeSplat(c, 'ply').length / 4)
  })

  it('reads version 2 (xyz rotations)', () => {
    const count = 1
    const raw = new Uint8Array(16 + 9 + 1 + 3 + 3 + 3)
    const dv = new DataView(raw.buffer)
    dv.setUint32(0, 0x5053474e, true); dv.setUint32(4, 2, true); dv.setUint32(8, count, true)
    dv.setUint8(12, 0); dv.setUint8(13, 12)
    // position x = 1.0 => 4096
    raw[16] = 0x00; raw[17] = 0x10; raw[18] = 0x00
    raw[25] = 255 // alpha
    raw[26] = 128; raw[27] = 128; raw[28] = 128 // colour ~ mid
    raw[29] = 160; raw[30] = 160; raw[31] = 160 // scale exp(0) = 1
    raw[32] = 128; raw[33] = 128; raw[34] = 128 // rotation ~ identity
    const c = readSplat(gzipSync(raw), 'v2.spz')
    const s = getSplat(c, 0)
    expect(s.position[0]).toBeCloseTo(1)
    expect(s.scale[0]).toBeCloseTo(1)
    expect(s.opacity).toBe(1)
    sameRotation(s.rotation, [0, 0, 0, 1], 1e-3)
  })

  it('reports damage clearly', () => {
    const bytes = writeSplat(sample(10), 'spz')
    expect(() => readSplat(bytes.subarray(0, 30), 'cut.spz')).toThrow(/damaged|cut short/)
    expect(() => readSplat(gzipSync(new Uint8Array(32)), 'zeros.spz')).toThrow(/not an SPZ/)
    const v5 = new Uint8Array(32)
    new DataView(v5.buffer).setUint32(0, 0x5053474e, true)
    new DataView(v5.buffer).setUint32(4, 5, true)
    expect(() => readSplat(v5, 'v5.spz')).toThrow(/version 5/)
  })

  it('refuses positions too far for 24-bit fixed point', () => {
    const c = sample(2)
    c.positions[0] = 1e7
    expect(() => writeSplat(c, 'spz')).toThrow(/too far/)
  })
})

describe('.splat', () => {
  it('round-trips within byte precision', () => {
    const c = sample(30)
    const bytes = writeSplat(c, 'splat')
    expect(bytes.length).toBe(30 * 32)
    expectClose(c, readSplat(bytes, 'a.splat'), { pos: 0, scaleRel: 1e-6, color: 0.5 / 255 + 1e-6, alpha: 0.5 / 255 + 1e-6, rot: 2e-3 })
  })
  it('rejects a length that is not whole rows', () => {
    expect(() => readSplat(new Uint8Array(33), 'bad.splat')).toThrow(/32 bytes/)
  })
})

describe('.ksplat', () => {
  function buildKsplat(c: SplatCloud): Uint8Array {
    // Compression level 0, one section, no buckets, no SH.
    const per = 12 + 12 + 16 + 4
    const out = new Uint8Array(4096 + 1024 + per * c.count)
    const dv = new DataView(out.buffer)
    dv.setUint8(0, 0); dv.setUint8(1, 1)
    dv.setUint32(4, 1, true); dv.setUint32(8, 1, true); dv.setUint32(12, c.count, true); dv.setUint32(16, c.count, true)
    dv.setUint16(20, 0, true)
    const h = 4096
    dv.setUint32(h, c.count, true); dv.setUint32(h + 4, c.count, true)
    let o = 4096 + 1024
    for (let i = 0; i < c.count; i++) {
      const s = getSplat(c, i)
      for (const v of s.position) { dv.setFloat32(o, v, true); o += 4 }
      for (const v of s.scale) { dv.setFloat32(o, v, true); o += 4 }
      for (const v of [s.rotation[3], s.rotation[0], s.rotation[1], s.rotation[2]]) { dv.setFloat32(o, v, true); o += 4 }
      for (const v of s.color) out[o++] = Math.round(v * 255)
      out[o++] = Math.round(s.opacity * 255)
    }
    return out
  }
  it('reads an uncompressed file', () => {
    const c = sample(12)
    const bytes = buildKsplat(c)
    expect(detectSplatFormat(bytes, 'x.bin')).toBe('ksplat')
    expectClose(c, readSplat(bytes, 'a.ksplat'), { pos: 1e-6, scaleRel: 1e-5, color: 0.5 / 255 + 1e-6, alpha: 0.5 / 255 + 1e-6, rot: 1e-6 })
  })
  it('reports a cut file', () => {
    const bytes = buildKsplat(sample(12))
    expect(() => readSplat(bytes.subarray(0, bytes.length - 10), 'cut.ksplat')).toThrow(/cut short/)
  })
})

describe('other formats', () => {
  it('names SOG and glTF clearly', () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
    expect(() => readSplat(zip, 'world.sog')).toThrow(/SOG/)
    expect(() => readSplat(new TextEncoder().encode('{"asset":{}}'), 'a.gltf')).toThrow(/glTF/)
  })
  it('recognises splat file names', () => {
    expect(isSplatFileName('a/b/Room.SPZ')).toBe(true)
    expect(isSplatFileName('a.png')).toBe(false)
  })
})

describe('data helpers', () => {
  it('bounds, robust bounds ignore a floater', () => {
    const c = sample(2000)
    c.positions[0] = 5000
    expect(cloudBounds(c).max[0]).toBe(5000)
    expect(robustBounds(c).max[0]).toBeLessThan(11)
  })
  it('crop, subset, concat, clone keep data in step', () => {
    const c = sample(100, 2)
    const box = { min: [-5, -10, -5] as [number, number, number], max: [5, 10, 5] as [number, number, number] }
    const inside = cropCloud(c, box)
    const outside = cropCloud(c, box, true)
    expect(inside.count + outside.count).toBe(100)
    assertCloud(inside)
    const all = concatClouds([inside, outside])
    expect(all.count).toBe(100)
    expect(all.sh?.degree).toBe(2)
    expect(concatClouds([inside, withoutSH(outside)]).sh).toBeUndefined()
    const sub = subsetCloud(c, [3, 1])
    expect(getSplat(sub, 0)).toEqual(getSplat(c, 3))
    expect(Array.from(sub.sh!.coeffs.slice(0, shCoeffCount(2) * 3))).toEqual(Array.from(c.sh!.coeffs.slice(3 * 24, 4 * 24)))
    const copy = cloneCloud(c)
    copy.positions[0] = 99
    expect(c.positions[0]).not.toBe(99)
  })
  it('transforms positions, rotations and scales', () => {
    const c = sample(20)
    // 90 degrees around y, scale 2, translate (1,2,3): column-major.
    const m = [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 1, 2, 3, 1]
    const t = transformCloud(c, m)
    for (let i = 0; i < c.count; i++) {
      const a = getSplat(c, i), b = getSplat(t, i)
      expect(b.position[0]).toBeCloseTo(2 * a.position[2] + 1, 5)
      expect(b.position[1]).toBeCloseTo(2 * a.position[1] + 2, 5)
      expect(b.position[2]).toBeCloseTo(-2 * a.position[0] + 3, 5)
      expect(b.scale[0]).toBeCloseTo(a.scale[0] * 2, 5)
    }
    // A mirror keeps the ellipsoid: check the covariance of one splat.
    const one = sample(1)
    const mir = transformCloud(one, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    const cov = (s: ReturnType<typeof getSplat>) => {
      const [x, y, z, w] = s.rotation
      const R = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
        [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
        [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
      ]
      const S = s.scale
      return [0, 1, 2].map((i) => [0, 1, 2].map((j) => [0, 1, 2].reduce((acc, k) => acc + R[i]![k]! * S[k]! * S[k]! * R[j]![k]!, 0)))
    }
    const a = cov(getSplat(one, 0)), b = cov(getSplat(mir, 0))
    const F = [-1, 1, 1]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(b[i]![j]!).toBeCloseTo(F[i]! * F[j]! * a[i]![j]!, 6)
  })
  it('assertCloud names the broken array', () => {
    const c = sample(3)
    c.opacities = new Float32Array(2)
    expect(() => assertCloud(c)).toThrow(/opacities/)
  })
})

describe('component fix', () => {
  it('defaults and the up-axis fix', () => {
    const comp = SplatComponentSchema.parse({ file: 'a.ply' })
    expect(comp.fix.up).toBe('y')
    expect(comp.followMood).toBe(true)
    const m = splatFixMatrix({ fix: { up: '-y', turn: 0, mirror: false, scale: 2, offset: [0, 1, 0] } })
    expect(mat4Apply(m, [0, -1, 0])).toEqual([0, 3, 0])
    const z = splatFixMatrix({ fix: { ...comp.fix, up: 'z' } })
    const p = mat4Apply(z, [0, 0, 1])
    expect(p[1]).toBeCloseTo(1)
    const turn = splatFixMatrix({ fix: { ...comp.fix, turn: 90 } })
    const q = mat4Apply(turn, [1, 0, 0])
    expect(q[2]).toBeCloseTo(-1)
  })
  it('base centre offset sits the box on the origin', () => {
    const fix = { up: '-y' as const, turn: 0, mirror: false, scale: 1, offset: [0, 0, 0] as [number, number, number] }
    const off = baseCentreOffset(fix, { min: [-1, -3, 2], max: [1, 1, 4] })
    const m = splatFixMatrix({ fix: { ...fix, offset: off } })
    // file y = 1 is the lowest point after flipping (-y up) -> y 0.
    expect(mat4Apply(m, [0, 1, 3])[1]).toBeCloseTo(0)
    expect(mat4Apply(m, [0, 1, 3])[0]).toBeCloseTo(0)
    expect(mat4Apply(m, [0, 1, 3])[2]).toBeCloseTo(0)
  })
  it('turning and resizing keep the splat standing where it stood', () => {
    const bounds = { min: [-1, -3, 2] as const, max: [3, 1, 6] as const }
    const start: SplatFix = { up: 'z', turn: 30, mirror: true, scale: 1.5, offset: [0, 0, 0] }
    const fix = { ...start, offset: baseCentreOffset(start, bounds) }
    // The base centre of the box under the new fix is where the turned/resized offset puts it.
    const toFile = (f: SplatFix) => {
      return baseCentreOffset(f, bounds)
    }
    for (const change of [{ turn: 120 }, { scale: 0.25 }, { turn: -45, scale: 3 }]) {
      const next = withTurnOrScale(fix, change)
      expect(next.offset[0]).toBeCloseTo(toFile(next)[0], 2)
      expect(next.offset[1]).toBeCloseTo(toFile(next)[1], 2)
      expect(next.offset[2]).toBeCloseTo(toFile(next)[2], 2)
    }
    // A hand-moved offset moves with the turn too: the point at the origin stays at the origin.
    const moved: SplatFix = { ...fix, offset: [0.4, 0.2, -1.1] }
    const at = (f: typeof fix, p: [number, number, number]) => mat4Apply(splatFixMatrix({ fix: f }), p)
    const lin = splatFixMatrix({ fix: { ...moved, offset: [0, 0, 0] } })
    // Find the file point that maps to the origin (solve the 3x3 by Cramer's rule).
    const [a, b, c, d, e, f2, g, h, i] = [lin[0]!, lin[4]!, lin[8]!, lin[1]!, lin[5]!, lin[9]!, lin[2]!, lin[6]!, lin[10]!]
    const det = a * (e * i - f2 * h) - b * (d * i - f2 * g) + c * (d * h - e * g)
    const [x, y, z] = moved.offset.map((v) => -v) as [number, number, number]
    const p: [number, number, number] = [
      (x * (e * i - f2 * h) - b * (y * i - f2 * z) + c * (y * h - e * z)) / det,
      (a * (y * i - f2 * z) - x * (d * i - f2 * g) + c * (d * z - y * g)) / det,
      (a * (e * z - y * h) - b * (d * z - y * g) + x * (d * h - e * g)) / det,
    ]
    for (const v of at(moved, p)) expect(v).toBeCloseTo(0)
    for (const v of at(withTurnOrScale(moved, { turn: 200, scale: 0.7 }), p)) expect(v).toBeCloseTo(0, 4)
    expect(withTurnOrScale(moved, { scale: 0 })).toBe(moved)
  })
  it('sliders on Turn and Real size keep the splat standing where it stood', () => {
    const fix = { up: 'y' as const, turn: 0, mirror: false, scale: 1, offset: [1, 0.5, -2] as [number, number, number] }
    const entity = { id: 'a', name: 'A', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { splat: { file: 'x.spz', fix } } } as unknown as Entity
    const turned = withEntityValue(entity, ['splat', 'fix', 'turn'], 90)
    expect((turned.components.splat as { fix: typeof fix }).fix).toEqual(withTurnOrScale(SplatComponentSchema.parse({ file: 'x.spz', fix }).fix, { turn: 90 }))
    const grown = withEntityValue(entity, ['splat', 'fix', 'scale'], 2)
    expect((grown.components.splat as { fix: typeof fix }).fix.offset).toEqual([2, 1, -4])
    // Other splat fields are written as they are.
    expect((withEntityValue(entity, ['splat', 'brightness'], 1.5).components.splat as { brightness: number }).brightness).toBe(1.5)
  })
})

describe('synthetic content', () => {
  it('makes valid clouds of sensible size', () => {
    const room = splatRoom({ spacing: 0.1 })
    assertCloud(room)
    const b = cloudBounds(room)
    expect(b.min[1]).toBeGreaterThanOrEqual(-0.01)
    expect(b.max[1]).toBeLessThanOrEqual(3.2)
    expect(room.count).toBeGreaterThan(5000)
    const field = splatField(10000)
    assertCloud(field)
    expect(field.count).toBe(10000)
    // Deterministic.
    expect(splatStatue({ spacing: 0.1 }).positions.slice(0, 30)).toEqual(splatStatue({ spacing: 0.1 }).positions.slice(0, 30))
  })
})
