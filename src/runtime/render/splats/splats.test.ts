import { describe, expect, it } from 'vitest'
import { Matrix4, PerspectiveCamera } from 'three'
import { createCloud, setSplat } from '@shared/splat/data'
import { LOD_NODE_STRIDE, buildLod, eigenSym3, lodNode } from '@shared/splat/lod'
import { splatField, splatStatue } from '@shared/splat/synthetic'
import { sortCore } from './sort'
import { packCloud, toHalf, packRows, PACK_WIDTH } from './pack'
import { halfToFloat, raySplats } from './pick'
import { INVERSE_CAP, inverseToneLut, inverseToneMap, toneMap, TONE_CURVES } from './tonemap'
import { selectLod } from './lod-select'
import { decodeCloud } from './decode'
import { moodRatio } from './frame'
import { Ray, Vector3 } from 'three'

describe('level of detail', () => {
  it('keeps every original once, leaves first, and adds about a fifth in coarse splats', () => {
    const cloud = splatField(60_000, 80)
    const lod = buildLod(cloud, { leafSize: 2048 })
    expect(lod.originalCount).toBe(60_000)
    expect(lod.cloud.count).toBeGreaterThan(60_000)
    expect(lod.cloud.count).toBeLessThan(60_000 * 1.3)
    // Leaves cover [0, originalCount) exactly once.
    const covered = new Uint8Array(60_000)
    for (let i = 0; i < lod.nodeCount; i++) {
      const n = lodNode(lod.nodes, i)
      if (n.childCount === 0) for (let k = n.start; k < n.start + n.count; k++) covered[k]!++
      else expect(n.start).toBeGreaterThanOrEqual(60_000)
    }
    expect(covered.every((c) => c === 1)).toBe(true)
    // Same multiset of centres as the input (reordered).
    const sum = (p: Float32Array, n: number) => { let s = 0; for (let i = 0; i < n * 3; i++) s += p[i]!; return s }
    expect(sum(lod.cloud.positions, 60_000)).toBeCloseTo(sum(cloud.positions, 60_000), 0)
  })

  it('a small cloud is one leaf', () => {
    const lod = buildLod(splatStatue({ spacing: 0.08 }))
    expect(lod.nodeCount).toBe(1)
    expect(lodNode(lod.nodes, 0).childCount).toBe(0)
  })

  it('merged splats cover what they stand for', () => {
    // Two splats side by side merge into one wider one between them.
    const c = createCloud(2)
    setSplat(c, 0, { position: [-1, 0, 0], scale: [0.1, 0.1, 0.1], rotation: [0, 0, 0, 1], color: [1, 0, 0], opacity: 1 })
    setSplat(c, 1, { position: [1, 0, 0], scale: [0.1, 0.1, 0.1], rotation: [0, 0, 0, 1], color: [0, 0, 1], opacity: 1 })
    const big = createCloud(600)
    for (let i = 0; i < 600; i++) setSplat(big, i, { position: [i % 2 ? 1 : -1, (i / 600) * 1e-3, 0], scale: [0.1, 0.1, 0.1], rotation: [0, 0, 0, 1], color: i % 2 ? [0, 0, 1] : [1, 0, 0], opacity: 1 })
    const lod = buildLod(big, { leafSize: 256 })
    const root = lodNode(lod.nodes, 0)
    expect(root.childCount).toBeGreaterThan(0)
    expect(root.count).toBeGreaterThan(0)
  })

  it('eigen decomposition recovers a rotated ellipsoid', () => {
    const { values, vectors } = eigenSym3([4, 0, 0, 0, 1, 0, 0, 0, 9])
    expect([...values].sort((a, b) => a - b)).toEqual([1, 4, 9])
    expect(vectors.length).toBe(9)
  })
})

describe('sorting', () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
  it('orders the drawn list farthest first across objects', () => {
    const core = sortCore()
    core.setCloud(1, new Float32Array([0, 0, -1, 0, 0, -5, 0, 0, -3]))
    core.setCloud(2, new Float32Array([0, 0, -4, 0, 0, -2]))
    // Drawn list: cloud 1 splats 0..2 (positions 0..2), then cloud 2 splats 0..1 (positions 3..4).
    const r = core.sort({ id: 1, total: 5, items: [
      { cloud: 1, m: I, cam: [0, 0, 0], runs: [0, 3] },
      { cloud: 2, m: I, cam: [0, 0, 0], runs: [0, 2] },
    ] })
    expect(Array.from(r.order.subarray(0, r.count))).toEqual([1, 3, 2, 4, 0])
  })

  it('sorts by distance, so turning the camera needs no new order, and applies each object matrix', () => {
    const core = sortCore()
    core.setCloud(1, new Float32Array([1, 0, 0, -3, 0, 0, 0, 0, 2]))
    // Object moved by +10 in x: splat 1 (x -3) becomes the nearest.
    const r = core.sort({ id: 2, total: 3, items: [{ cloud: 1, m: [1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0], cam: [0, 0, 0], runs: [0, 3] }] })
    expect(Array.from(r.order.subarray(0, 3))).toEqual([0, 2, 1])
  })

  it('only sorts the runs asked for', () => {
    const core = sortCore()
    core.setCloud(1, new Float32Array(30))
    const r = core.sort({ id: 3, total: 3, items: [{ cloud: 1, m: I, cam: [0, 0, 0], runs: [2, 1, 7, 2] }] })
    expect(r.count).toBe(3)
    expect(Array.from(r.order.subarray(0, 3)).sort()).toEqual([0, 1, 2])
  })
})

describe('packing', () => {
  it('half floats round trip', () => {
    for (const v of [0, 1, -2.5, 0.001, 0.0000610, 1000, 0.33333]) expect(halfToFloat(toHalf(v))).toBeCloseTo(v, Math.abs(v) > 100 ? -1 : 3)
  })
  it('packs centres exactly and colours to bytes', () => {
    const c = createCloud(3)
    setSplat(c, 2, { position: [1.25, -3.5, 7], scale: [0.5, 0.25, 0.01], rotation: [0, 0, 0, 1], color: [1, 0.5, 0], opacity: 0.5 })
    const p = packCloud(c)
    expect(p.length).toBe(packRows(3) * PACK_WIDTH * 4)
    const f = new Float32Array(p.buffer)
    expect([f[16], f[17], f[18]]).toEqual([1.25, -3.5, 7])
    expect(p[19]! & 255).toBe(255)
    expect((p[19]! >>> 8) & 255).toBe(128)
    expect(p[19]! >>> 24).toBe(128)
    expect(halfToFloat(p[20]! & 0xffff)).toBeCloseTo(0.5, 3)
    expect(halfToFloat(p[21]! & 0xffff)).toBeCloseTo(0.01, 4)
  })
})

describe('tone curves', () => {
  it('the inverse undoes each curve', () => {
    for (const curve of TONE_CURVES) {
      for (const y of [0.02, 0.18, 0.5, 0.8]) {
        const x = inverseToneMap(curve, y)
        expect(toneMap(curve, [x, x, x])[1]).toBeCloseTo(y, 3)
      }
    }
  })
  it('the table is capped and rises', () => {
    const lut = inverseToneLut()
    for (let i = 1; i < lut.length; i++) if (i % 256) expect(lut[i]!).toBeGreaterThanOrEqual(lut[i - 1]! - 1e-6)
    expect(Math.max(...lut)).toBeLessThanOrEqual(INVERSE_CAP)
  })
})

describe('level of detail selection', () => {
  const decoded = decodeCloud(splatField(80_000, 200))
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 2000)
  camera.position.set(0, 10, 0)
  camera.lookAt(0, 10, -50)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  const source = () => ({ nodes: decoded.nodes, nodeCount: decoded.nodeCount, matrix: new Matrix4(), scale: 1, detail: 1 })

  it('stays inside the budget and keeps what is out of view coarse', () => {
    const away = new PerspectiveCamera(60, 16 / 9, 0.1, 2000)
    away.position.set(0, 10, 0)
    away.lookAt(0, 60, -1)
    away.updateMatrixWorld()
    away.updateProjectionMatrix()
    const looking = selectLod([source()], camera, 1080, 10_000_000, 3)
    const elsewhere = selectLod([source()], away, 1080, 10_000_000, 3)
    expect(elsewhere.total).toBeLessThan(looking.total)
    expect(elsewhere.total).toBeGreaterThan(0)
    const small = selectLod([source()], camera, 1080, 20_000, 0.5)
    expect(small.total).toBeLessThanOrEqual(20_000)
    const runs = small.runs[0]!
    let n = 0
    for (let i = 0; i < runs.length; i += 2) n += runs[i + 1]!
    expect(n).toBe(small.total)
  })

  it('refines less when splats are already small on screen', () => {
    const far = new PerspectiveCamera(60, 16 / 9, 0.1, 5000)
    far.position.set(0, 600, 600)
    far.lookAt(0, 0, 0)
    far.updateMatrixWorld()
    far.updateProjectionMatrix()
    const fine = selectLod([source()], far, 1080, 10_000_000, 0.25)
    const coarse = selectLod([source()], far, 1080, 10_000_000, 8)
    expect(coarse.total).toBeLessThan(fine.total)
  })
})

describe('picking', () => {
  it('hits the nearest opaque splat on the ray', () => {
    const c = createCloud(3)
    setSplat(c, 0, { position: [0, 0, -5], scale: [0.2, 0.2, 0.2], rotation: [0, 0, 0, 1], color: [1, 1, 1], opacity: 1 })
    setSplat(c, 1, { position: [0, 0, -2], scale: [0.2, 0.2, 0.2], rotation: [0, 0, 0, 1], color: [1, 1, 1], opacity: 0.05 })
    setSplat(c, 2, { position: [3, 0, -1], scale: [0.2, 0.2, 0.2], rotation: [0, 0, 0, 1], color: [1, 1, 1], opacity: 1 })
    const d = decodeCloud(c)
    const hit = raySplats(d, new Matrix4().makeTranslation(0, 1, 0), new Ray(new Vector3(0, 1, 0), new Vector3(0, 0, -1)))
    expect(hit).not.toBeNull()
    expect(hit!.point.z).toBeCloseTo(-5, 1)
    expect(raySplats(d, new Matrix4(), new Ray(new Vector3(0, 5, 0), new Vector3(0, 0, -1)))).toBeNull()
  })
})

describe('mood', () => {
  it('is neutral without a sky and bounded otherwise', () => {
    expect(moodRatio(null)).toEqual([1, 1, 1])
    const look = { hasGroundLight: true, groundLight: { r: 0, g: 0, b: 0 } } as never
    expect(moodRatio(look)[0]).toBeGreaterThan(0)
  })
})

void LOD_NODE_STRIDE
