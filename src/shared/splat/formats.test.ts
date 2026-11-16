import { describe, expect, it } from 'vitest'
import { gunzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { decompress } from 'fzstd'
import { SPZLoader } from 'three/examples/jsm/loaders/SPZLoader.js'
import { createCloud, getSplat, setSplat, transformCloud, type SplatCloud } from './data'
import { readSplat, readSplatAsync, readSplatWithInfo, writeSplat, SplatFileError } from './io'
import { guessUp } from './orient'
import { rng, splatRoom, splatStatue } from './synthetic'
import type { DecodedImage } from './formats/sog'

function sample(count = 40, shDegree = 0, seed = 11): SplatCloud {
  const r = rng(seed)
  const c = createCloud(count, shDegree)
  for (let i = 0; i < count; i++) {
    const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5]
    const l = Math.hypot(...q)
    setSplat(c, i, {
      position: [(r() - 0.5) * 8, (r() - 0.5) * 4, (r() - 0.5) * 8],
      scale: [0.02 + r() * 0.2, 0.02 + r() * 0.2, 0.01 + r() * 0.05],
      rotation: [q[0]! / l, q[1]! / l, q[2]! / l, q[3]! / l],
      color: [0.1 + r() * 0.8, 0.1 + r() * 0.8, 0.1 + r() * 0.8],
      opacity: 0.1 + r() * 0.85,
    })
  }
  if (c.sh) for (let i = 0; i < c.sh.coeffs.length; i++) c.sh.coeffs[i] = (r() - 0.5) * 0.6
  return c
}

/** A valid zstd frame made of raw (stored) blocks: what any zstd decoder must read. */
function zstdStored(data: Uint8Array): Uint8Array {
  const parts: number[] = [0x28, 0xb5, 0x2f, 0xfd, 0xa0, data.length & 255, (data.length >> 8) & 255, (data.length >> 16) & 255, (data.length >>> 24) & 255]
  const max = 128 * 1024
  for (let o = 0; o < data.length || o === 0; o += max) {
    const n = Math.min(max, data.length - o)
    const last = o + n >= data.length ? 1 : 0
    const h = last | (0 << 1) | (n << 3)
    parts.push(h & 255, (h >> 8) & 255, (h >> 16) & 255)
    for (let i = 0; i < n; i++) parts.push(data[o + i]!)
    if (data.length === 0) break
  }
  return new Uint8Array(parts)
}

/** SPZ version 4 from our version 3 (same streams, zstd instead of one gzip). */
function toSpzV4(v3: Uint8Array): Uint8Array {
  const raw = gunzipSync(v3)
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const count = dv.getUint32(8, true)
  const degree = dv.getUint8(12)
  const shPer = [0, 3, 8, 15, 24][degree]!
  const sizes = [count * 9, count, count * 3, count * 3, count * 4, count * shPer * 3]
  let o = 16
  const streams = sizes.filter((s) => s > 0).map((s) => zstdStored(raw.subarray(o, (o += s))))
  const head = new Uint8Array(32 + streams.length * 16)
  const hv = new DataView(head.buffer)
  hv.setUint32(0, 0x5053474e, true)
  hv.setUint32(4, 4, true)
  hv.setUint32(8, count, true)
  hv.setUint8(12, degree)
  hv.setUint8(13, dv.getUint8(13))
  hv.setUint8(14, 0)
  hv.setUint8(15, streams.length)
  hv.setUint32(16, 32, true)
  let k = 0
  streams.forEach((s, i) => {
    hv.setBigUint64(32 + i * 16, BigInt(s.length), true)
    hv.setBigUint64(32 + i * 16 + 8, BigInt(sizes.filter((x) => x > 0)[k++]!), true)
  })
  const out = new Uint8Array(head.length + streams.reduce((n, s) => n + s.length, 0))
  out.set(head)
  let p = head.length
  for (const s of streams) {
    out.set(s, p)
    p += s.length
  }
  return out
}

describe('SPZ version 4', () => {
  it('reads zstd streams like version 3, with higher-order colour', () => {
    for (const deg of [0, 1, 3]) {
      const c = sample(50, deg)
      const v3 = writeSplat(c, 'spz')
      const v4 = toSpzV4(v3)
      const a = readSplat(v3, 'a.spz')
      const b = readSplatWithInfo(v4, 'b.spz')
      expect(b.info.notes).toContain('SPZ version 4')
      expect(b.cloud.count).toBe(50)
      expect(Array.from(b.cloud.positions)).toEqual(Array.from(a.positions))
      expect(Array.from(b.cloud.rotations)).toEqual(Array.from(a.rotations))
      expect(Array.from(b.cloud.colors)).toEqual(Array.from(a.colors))
      if (deg) expect(Array.from(b.cloud.sh!.coeffs)).toEqual(Array.from(a.sh!.coeffs))
    }
  })

  it('agrees with three.js own SPZ loader on positions', () => {
    const c = sample(30, 1)
    const v4 = toSpzV4(writeSplat(c, 'spz'))
    const loader = new SPZLoader() as unknown as { parseRawSPZV4(b: Uint8Array, z: { decode(c: Uint8Array, n: number): Uint8Array }): { getAttribute(n: string): { array: Float32Array } } }
    const geo = loader.parseRawSPZV4(v4, { decode: (d) => decompress(d) })
    const ours = readSplat(v4, 'x.spz')
    const theirs = geo.getAttribute('position').array
    for (let i = 0; i < ours.count * 3; i++) expect(ours.positions[i]).toBeCloseTo(theirs[i]!, 5)
  })

  it('reports a cut file clearly', () => {
    const v4 = toSpzV4(writeSplat(sample(20), 'spz'))
    expect(() => readSplat(v4.subarray(0, v4.length - 30), 'cut.spz')).toThrow(SplatFileError)
  })
})

/** A SOG file (version 2 or 3) with its images given as raw pixels (decoded by the test's own decoder). */
function makeSog(c: SplatCloud, version: 2 | 3): { bytes: Uint8Array; decode: (b: Uint8Array, n: string) => Promise<DecodedImage> } {
  const n = c.count
  const W = 8
  const H = Math.ceil(n / W)
  const img = () => new Uint8Array(W * H * 4).fill(255)
  const lo = img(), hi = img(), sc = img(), qu = img(), s0 = img()
  const log = (x: number) => Math.sign(x) * Math.log(Math.abs(x) + 1)
  const mins = [0, 1, 2].map((a) => Math.min(...Array.from({ length: n }, (_, i) => log(c.positions[i * 3 + a]!))))
  const maxs = [0, 1, 2].map((a) => Math.max(...Array.from({ length: n }, (_, i) => log(c.positions[i * 3 + a]!))))
  const scaleBook = Array.from({ length: 256 }, (_, i) => -6 + (i / 255) * 6)
  const colorBook = Array.from({ length: 256 }, (_, i) => -2 + (i / 255) * 4)
  const nearest = (book: number[], v: number) => book.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(book[best]! - v) ? i : best), 0)
  for (let i = 0; i < n; i++) {
    const s = getSplat(c, i)
    for (let a = 0; a < 3; a++) {
      const q = Math.round(((log(s.position[a]!) - mins[a]!) / (maxs[a]! - mins[a]! || 1)) * 65535)
      lo[i * 4 + a] = q & 255
      hi[i * 4 + a] = q >> 8
      sc[i * 4 + a] = nearest(scaleBook, Math.log(s.scale[a]!))
      s0[i * 4 + a] = nearest(colorBook, (s.color[a]! - 0.5) / 0.28209479177387814)
    }
    s0[i * 4 + 3] = version === 3 ? Math.round(204 * Math.sqrt(s.opacity)) : Math.round(s.opacity * 255)
    // Rotation (w, x, y, z).
    let [x, y, z, w] = s.rotation
    if (w < 0) [x, y, z, w] = [-x, -y, -z, -w]
    if (version === 3) {
      const theta = Math.acos(Math.min(1, w)) * 2
      const sinH = Math.sin(theta / 2)
      const r = theta / Math.PI
      const k = sinH > 1e-9 ? r / sinH : 0
      ;[x, y, z].forEach((v, a) => (qu[i * 4 + a] = Math.round(v * k * 127 + 128)))
    } else {
      const wxyz = [w, x, y, z]
      let largest = 0
      for (let j = 1; j < 4; j++) if (Math.abs(wxyz[j]!) > Math.abs(wxyz[largest]!)) largest = j
      const sign = wxyz[largest]! < 0 ? -1 : 1
      const rest = wxyz.filter((_, j) => j !== largest).map((v) => v * sign)
      rest.forEach((v, a) => (qu[i * 4 + a] = Math.round(((v * Math.SQRT2 + 1) / 2) * 255)))
      qu[i * 4 + 3] = 252 + largest
    }
  }
  const meta = { version, count: n, means: { mins, maxs, files: ['means_l.webp', 'means_u.webp'] }, scales: { codebook: scaleBook, files: ['scales.webp'] }, quats: { files: ['quats.webp'] }, sh0: { codebook: colorBook, files: ['sh0.webp'] } }
  const images: Record<string, Uint8Array> = { 'means_l.webp': lo, 'means_u.webp': hi, 'scales.webp': sc, 'quats.webp': qu, 'sh0.webp': s0 }
  const zip = zipSync({ 'meta.json': new TextEncoder().encode(JSON.stringify(meta)), ...Object.fromEntries(Object.keys(images).map((k) => [k, new TextEncoder().encode(k)])) })
  return { bytes: zip, decode: async (b) => ({ width: W, height: H, data: images[new TextDecoder().decode(b)]! }) }
}

describe('SOG', () => {
  for (const version of [2, 3] as const) {
    it(`reads version ${version}`, async () => {
      const c = sample(24)
      const { bytes, decode } = makeSog(c, version)
      const { cloud, info } = await readSplatAsync(bytes, 'scene.sog', { decodeImage: decode })
      expect(info.format).toBe('sog')
      expect(cloud.count).toBe(24)
      for (let i = 0; i < 24; i++) {
        const a = getSplat(c, i), b = getSplat(cloud, i)
        for (let k = 0; k < 3; k++) {
          expect(Math.abs(a.position[k]! - b.position[k]!)).toBeLessThan(2e-3)
          expect(Math.abs(Math.log(a.scale[k]! / b.scale[k]!))).toBeLessThan(0.02)
          expect(Math.abs(a.color[k]! - b.color[k]!)).toBeLessThan(0.01)
        }
        expect(Math.abs(a.opacity - b.opacity)).toBeLessThan(0.012)
        const dot = Math.abs(a.rotation.reduce((s, v, j) => s + v * b.rotation[j]!, 0))
        expect(dot).toBeGreaterThan(0.995)
      }
    })
  }
  it('explains what it cannot read', async () => {
    const zip = zipSync({ 'meta.json': new TextEncoder().encode('{"count":1}') })
    await expect(readSplatAsync(zip, 'old.sog', { decodeImage: async () => ({ width: 1, height: 1, data: new Uint8Array(4) }) })).rejects.toThrow(/version 1/)
    expect(() => readSplat(zip, 'old.sog')).toThrow(/SOG/)
  })
})

/** A .glb with one KHR_gaussian_splatting primitive under a translated node. */
function makeGlb(c: SplatCloud, translate: [number, number, number], splat = true): Uint8Array {
  const n = c.count
  const arrays: Float32Array[] = []
  const attr = (data: Float32Array, type: string) => {
    arrays.push(data)
    return { index: arrays.length - 1, type }
  }
  const scale = new Float32Array(c.scales)
  const dc = new Float32Array(n * 3).map((_, i) => (c.colors[i]! - 0.5) / 0.28209479177387814)
  const list = [
    ['POSITION', attr(new Float32Array(c.positions), 'VEC3')],
    ['KHR_gaussian_splatting:SCALE', attr(scale, 'VEC3')],
    ['KHR_gaussian_splatting:ROTATION', attr(new Float32Array(c.rotations), 'VEC4')],
    ['KHR_gaussian_splatting:OPACITY', attr(new Float32Array(c.opacities), 'SCALAR')],
    ['KHR_gaussian_splatting:SH_DEGREE_0_COEF_0', attr(dc, 'VEC3')],
  ] as const
  let offset = 0
  const views = arrays.map((a) => {
    const v = { buffer: 0, byteOffset: offset, byteLength: a.byteLength }
    offset += a.byteLength
    return v
  })
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_gaussian_splatting'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: translate }],
    meshes: [{ primitives: [{ mode: 0, attributes: Object.fromEntries(list.map(([k], i) => [k, i])), ...(splat ? { extensions: { KHR_gaussian_splatting: { kernel: 'ellipse', colorSpace: 'srgb_rec709_display' } } } : {}) }] }],
    accessors: list.map(([, v], i) => ({ bufferView: i, componentType: 5126, count: n, type: v.type })),
    bufferViews: views,
    buffers: [{ byteLength: offset }],
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonLen = Math.ceil(jsonBytes.length / 4) * 4
  const total = 12 + 8 + jsonLen + 8 + offset
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, total, true)
  dv.setUint32(12, jsonLen, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLen)
  out.set(jsonBytes, 20)
  dv.setUint32(20 + jsonLen, offset, true)
  dv.setUint32(24 + jsonLen, 0x004e4942, true)
  let p = 28 + jsonLen
  for (const a of arrays) {
    out.set(new Uint8Array(a.buffer), p)
    p += a.byteLength
  }
  return out
}

describe('glTF KHR_gaussian_splatting', () => {
  it('reads a .glb, applies the node transform', () => {
    const c = sample(16)
    const { cloud, info } = readSplatWithInfo(makeGlb(c, [1, 2, 3]), 'scan.glb')
    expect(info.format).toBe('gltf')
    expect(info.upHint).toBe('y')
    for (let i = 0; i < 16; i++) {
      const a = getSplat(c, i), b = getSplat(cloud, i)
      expect(b.position[0]).toBeCloseTo(a.position[0] + 1, 5)
      expect(b.position[1]).toBeCloseTo(a.position[1] + 2, 5)
      expect(b.color[0]).toBeCloseTo(a.color[0], 5)
      expect(b.opacity).toBeCloseTo(a.opacity, 5)
    }
  })
  it('says a model is not a splat', () => {
    expect(() => readSplat(makeGlb(sample(2), [0, 0, 0], false), 'model.glb')).toThrow(/without Gaussian splats/)
  })
})

describe('which way is up', () => {
  const flipY = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]
  it('finds y up and y down from the splats', () => {
    const room = splatRoom({ spacing: 0.1 })
    expect(guessUp(room, 'unknown', '-y').up).toBe('y')
    expect(guessUp(transformCloud(room, flipY), 'unknown', 'y').up).toBe('-y')
  })
  it('finds z up', () => {
    const zup = transformCloud(splatRoom({ spacing: 0.1 }), [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1])
    expect(guessUp(zup, 'unknown', '-y').up).toBe('z')
  })
  it('reads Brush\'s vertical axis comment and decides the sign from the data', () => {
    const ply = writeSplat(transformCloud(splatStatue({ spacing: 0.06 }), flipY), 'ply')
    const text = new TextDecoder('latin1').decode(ply).replace('comment made by Foliage', 'comment Vertical axis: y  ')
    const bytes = new Uint8Array([...text].map((ch) => ch.charCodeAt(0)))
    const { cloud, info } = readSplatWithInfo(bytes, 'brush.ply')
    expect(info.upHint).toBe('y?')
    expect(guessUp(cloud, info.upHint, '-y').up).toBe('-y')
  })
})
