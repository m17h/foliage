import { describe, expect, it } from 'vitest'
import { BufferGeometry, IcosahedronGeometry, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, SkinnedMesh } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { ModelComponentSchema } from '@shared/scene'
import {
  errorPixels,
  LOD_COARSER,
  LOD_KEEP,
  LOD_MIN_TRIANGLES,
  lodEligible,
  lodSetOf,
  ModelLods,
  pickLod,
  pixelsPerUnit,
  planLevels,
  requestLods,
  type Simplify,
} from './lod'

/** An indexed sphere with this many subdivisions (detail 20: 8,820 triangles). */
function sphere(detail: number): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, detail))
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

async function lodsFor(geometry: BufferGeometry) {
  requestLods(geometry)
  for (let i = 0; i < 400 && lodSetOf(geometry) === undefined; i++) await new Promise((r) => setTimeout(r, 5))
  return lodSetOf(geometry)
}

describe('model LOD: choosing a version', () => {
  it('takes the simplest version within the pixel limit', () => {
    // Errors on screen of versions 0..3.
    expect(pickLod([0, 0.1, 0.5, 3], 0, 1)).toBe(2)
    expect(pickLod([0, 2, 4, 8], 0, 1)).toBe(0)
    expect(pickLod([0, 0.01, 0.02, 0.05], 0, 1)).toBe(3)
  })

  it('has hysteresis: no flicker at the boundary', () => {
    const t = 1
    // Coarser only below LOD_COARSER of the limit.
    expect(pickLod([0, t * (LOD_COARSER + 0.05)], 0, t)).toBe(0)
    expect(pickLod([0, t * (LOD_COARSER - 0.05)], 0, t)).toBe(1)
    // Already coarser: kept up to LOD_KEEP of the limit, then back to finer.
    expect(pickLod([0, t * (LOD_KEEP - 0.05)], 1, t)).toBe(1)
    expect(pickLod([0, t * (LOD_KEEP + 0.05)], 1, t)).toBe(0)
    // Walking back and forth across the boundary changes the version at most once each way.
    let level = 0
    let changes = 0
    for (const e of [0.7, 0.85, 0.95, 1.05, 0.95, 0.85, 0.95, 1.05, 1.1, 1.2, 1.3, 1.2]) {
      const next = pickLod([0, e], level, t)
      if (next !== level) changes++
      level = next
    }
    expect(changes).toBe(2)
  })

  it('measures error on screen by distance, scale and camera', () => {
    expect(errorPixels(0.01, 2, 10, 1000)).toBeCloseTo(2)
    expect(errorPixels(0.01, 1, 20, 1000)).toBeCloseTo(0.5)
    expect(errorPixels(0.01, 1, 0, 1000)).toBeGreaterThan(1000)
    const p = new PerspectiveCamera(60, 16 / 9, 0.1, 100)
    expect(pixelsPerUnit(p, 1080).perUnit).toBeCloseTo(1080 / (2 * Math.tan(Math.PI / 6)), 3)
    expect(pixelsPerUnit(p, 1080).flat).toBe(false)
    const o = new OrthographicCamera(-10, 10, 5, -5, 0.1, 100)
    expect(pixelsPerUnit(o, 1000)).toEqual({ perUnit: 100, flat: true })
  })
})

describe('model LOD: making versions', () => {
  it('plans versions from the one before, with errors adding up, and stops when a step saves too little', () => {
    const calls: number[] = []
    const fake: Simplify = (index, target) => {
      calls.push(index.length / 3)
      return [index.slice(0, target), 0.002]
    }
    const levels = planLevels(new Uint32Array(30000 * 3), fake, 10)
    expect(calls).toEqual([30000, 9000, 2700])
    expect(levels.map((l) => l.triangles)).toEqual([9000, 2700, 810])
    expect(levels.map((l) => +l.error.toFixed(4))).toEqual([0.02, 0.04, 0.06])
    // A simplifier that cannot get below 70% gives nothing.
    expect(planLevels(new Uint32Array(30000 * 3), (index) => [index.slice(0, Math.floor(index.length * 0.7 / 3) * 3), 0.001], 1)).toEqual([])
  })

  it('only heavy, indexed, single-material meshes without morphs get versions', () => {
    expect(lodEligible(sphere(20))).toBe(true)
    expect(sphere(20).index!.count / 3).toBeGreaterThanOrEqual(LOD_MIN_TRIANGLES)
    expect(lodEligible(sphere(8))).toBe(false)
    const plain = sphere(20).toNonIndexed()
    expect(lodEligible(plain)).toBe(false)
    const groups = sphere(20)
    groups.addGroup(0, 300, 0)
    groups.addGroup(300, 600, 1)
    expect(lodEligible(groups)).toBe(false)
    const morph = sphere(20)
    morph.morphAttributes.position = [morph.attributes.position!.clone()]
    expect(lodEligible(morph)).toBe(false)
  })

  it('makes real versions with meshoptimizer that share the original vertices', async () => {
    const g = sphere(30)
    const set = await lodsFor(g)
    expect(set).toBeTruthy()
    const levels = set!.levels
    expect(levels[0]!.geometry).toBe(g)
    expect(levels.length).toBeGreaterThanOrEqual(3)
    for (let k = 1; k < levels.length; k++) {
      expect(levels[k]!.triangles).toBeLessThan(levels[k - 1]!.triangles * 0.6)
      expect(levels[k]!.error).toBeGreaterThan(levels[k - 1]!.error)
      // Same vertex buffers, only a new index; same bounds.
      expect(levels[k]!.geometry.attributes.position).toBe(g.attributes.position)
      expect(levels[k]!.geometry.attributes.normal).toBe(g.attributes.normal)
      expect(levels[k]!.geometry.boundingSphere).toBe(g.boundingSphere)
    }
    // A unit sphere's simplest kept version stays close to it (under the 5% cap).
    expect(levels[levels.length - 1]!.error).toBeLessThan(0.1)
  })
})

describe('model LOD: each frame', () => {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 5000)
  camera.position.set(0, 0, 0)
  camera.updateMatrixWorld()

  function modelMesh(geometry: BufferGeometry, z: number, skinned = false): Mesh {
    const mesh = skinned ? new SkinnedMesh(geometry, new MeshStandardMaterial()) : new Mesh(geometry, new MeshStandardMaterial())
    mesh.position.set(0, 0, -z)
    mesh.userData.modelMesh = true
    mesh.updateMatrixWorld()
    return mesh
  }

  it('near copies draw the original, far ones a simpler version; skinned meshes, others and lod: false are left alone', async () => {
    const g = sphere(30)
    await lodsFor(g)
    const lods = new ModelLods()
    const near = modelMesh(g, 1.2)
    const far = modelMesh(g, 400)
    const skinned = modelMesh(g, 400, true)
    const shape = modelMesh(g, 400)
    delete shape.userData.modelMesh
    const off = modelMesh(g, 400)
    lods.update([near, far, skinned, shape, off], camera, 1080, 'medium')
    expect(near.geometry).toBe(g)
    expect(far.geometry).not.toBe(g)
    expect(far.geometry.userData.lodOf).toBe(g)
    expect(skinned.geometry).toBe(g)
    expect(shape.geometry).toBe(g)
    expect(lods.stats.simpler).toBe(2)
    expect(lods.stats.saved).toBeGreaterThan(0)
    // Turning LOD off for a model (its component's lod: false) brings the original back.
    off.userData.noLod = true
    lods.update([near, far, off], camera, 1080, 'medium')
    expect(off.geometry).toBe(g)
    expect(off.userData.lodBase).toBeUndefined()
  })

  it('a still camera never switches; coming close goes back to the original', async () => {
    const g = sphere(30)
    await lodsFor(g)
    const lods = new ModelLods()
    const mesh = modelMesh(g, 300)
    lods.update([mesh], camera, 1080, 'medium')
    const first = mesh.userData.lodLevel
    expect(first).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) {
      lods.update([mesh], camera, 1080, 'medium')
      expect(lods.stats.switches).toBe(0)
    }
    mesh.position.z = -2
    mesh.updateMatrixWorld()
    lods.update([mesh], camera, 1080, 'medium')
    expect(mesh.geometry).toBe(g)
    // Higher quality keeps more detail at the same distance.
    const a = modelMesh(g, 60)
    const b = modelMesh(g, 60)
    lods.update([a], camera, 1080, 'low')
    lods.update([b], camera, 1080, 'high')
    expect(a.userData.lodLevel).toBeGreaterThanOrEqual(b.userData.lodLevel as number)
  })

  it('old scenes read the same: a model without lod has it on', () => {
    const m = ModelComponentSchema.parse({ file: 'assets/models/rock.glb' })
    expect(m.lod).toBeUndefined()
    expect(ModelComponentSchema.parse({ file: 'x.glb', lod: false }).lod).toBe(false)
  })
})
