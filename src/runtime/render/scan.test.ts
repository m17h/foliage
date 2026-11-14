import { describe, expect, it } from 'vitest'
import { DirectionalLight, Group, Mesh, Object3D, PerspectiveCamera, PointLight, Scene } from 'three'
import { beginChains, matrixVersion, SceneScan, updateChain, updateWorldMatrices, useFastMatrices, walkStats } from './scan'

let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

/** Two identical trees: one updated by three, one by the fast walk. */
function twin(): { a: Object3D[]; b: Object3D[] } {
  const a: Object3D[] = [new Scene()]
  const b: Object3D[] = [new Scene()]
  for (let i = 1; i < 300; i++) {
    const p = Math.floor(rnd() * i)
    const kind = i % 37 === 0 ? 'camera' : i % 5 === 0 ? 'mesh' : 'group'
    const make = () => (kind === 'camera' ? new PerspectiveCamera() : kind === 'mesh' ? new Mesh() : new Group())
    const oa = make()
    const ob = make()
    // The same numbers for both (copying a quaternion would round the Euler angles differently).
    const v = [rnd() * 10, rnd() * 10, rnd() * 10, rnd(), rnd(), rnd(), 0.5 + rnd()]
    for (const o of [oa, ob]) {
      o.position.set(v[0]!, v[1]!, v[2]!)
      o.rotation.set(v[3]!, v[4]!, v[5]!)
      o.scale.setScalar(v[6]!)
    }
    a[p]!.add(oa)
    b[p]!.add(ob)
    a.push(oa)
    b.push(ob)
  }
  return { a, b }
}

function same(a: Object3D[], b: Object3D[]): void {
  for (let i = 0; i < a.length; i++) {
    const ea = a[i]!.matrixWorld.elements
    const eb = b[i]!.matrixWorld.elements
    if (ea.some((v, k) => v !== eb[k])) {
      const chain: string[] = []
      for (let up: Object3D | null = a[i]!; up; up = up.parent) chain.push(`${a.indexOf(up)}${up.matrixAutoUpdate ? '' : ' manual'}${(up as PerspectiveCamera).isCamera ? ' camera' : ''}`)
      throw new Error(`object ${i} differs: ${chain.join(' < ')}`)
    }
  }
}

describe('updateWorldMatrices', () => {
  it('gives the same world matrices as three, edit after edit', () => {
    const { a, b } = twin()
    a[0]!.updateMatrixWorld()
    updateWorldMatrices(b[0]!)
    same(a, b)
    const log: string[] = []
    for (let round = 0; round < 40; round++) {
      for (let n = 0; n < 12; n++) {
        const i = 1 + Math.floor(rnd() * (a.length - 1))
        const what = Math.floor(rnd() * 6)
        const j = Math.floor(rnd() * i)
        // Reparenting must not make a cycle: the new parent may not be inside the object.
        let inside = false
        for (let up: Object3D | null = a[j]!; up; up = up.parent) if (up === a[i]) inside = true
        log.push(`${i}:${what}:${j}`)
        for (const list of [a, b]) {
          const o = list[i]!
          if (what === 0) o.position.x = round + n
          else if (what === 1) o.rotation.y = round * 0.1 + n
          else if (what === 2) o.scale.z = 1 + n * 0.01
          else if (what === 3) {
            if (!inside) list[j]!.add(o)
          } else if (what === 4) {
            o.matrixAutoUpdate = !o.matrixAutoUpdate
            o.position.y += 1
          } else {
            o.matrix.makeTranslation(n, round, 0)
            o.matrixAutoUpdate = false
            o.matrixWorldNeedsUpdate = true
          }
        }
      }
      a[0]!.updateMatrixWorld()
      updateWorldMatrices(b[0]!)
      try { same(a, b) } catch (e) { console.log('DBG round', round, log.join(' ')); throw e }
    }
  })

  it('skips what did not move and bumps versions of what did', () => {
    const scene = new Scene()
    const parent = new Group()
    const child = new Mesh()
    const still = new Mesh()
    parent.add(child)
    scene.add(parent, still)
    updateWorldMatrices(scene)
    const v = matrixVersion(child)
    const s = matrixVersion(still)
    updateWorldMatrices(scene)
    expect(walkStats.recomputed).toBe(0)
    expect(matrixVersion(child)).toBe(v)
    parent.position.x = 3
    updateWorldMatrices(scene)
    expect(walkStats.recomputed).toBe(2)
    expect(matrixVersion(child)).toBe(v + 1)
    expect(matrixVersion(still)).toBe(s)
    expect(child.matrixWorld.elements[12]).toBe(3)
  })

  it('makes the renderer-called scene.updateMatrixWorld cheap without recursion', () => {
    const scene = new Scene()
    useFastMatrices(scene)
    const camera = new PerspectiveCamera()
    camera.position.z = 5
    scene.add(camera, new Mesh())
    scene.updateMatrixWorld()
    expect(camera.matrixWorldInverse.elements[14]).toBe(-5)
    scene.updateMatrixWorld()
    expect(walkStats.recomputed).toBe(0)
  })
})

describe('updateChain', () => {
  it('updates one object and its ancestors; their other children follow at the next walk', () => {
    const scene = new Scene()
    const root = new Group()
    const copy = new Group()
    const post = new Mesh()
    const flame = new Mesh()
    flame.position.y = 2
    scene.add(root)
    root.add(copy)
    copy.add(post, flame)
    updateWorldMatrices(scene)
    beginChains()
    expect(updateChain(post, root)).toBe(false)
    copy.position.x = 5
    beginChains()
    expect(updateChain(post, root)).toBe(true)
    expect(post.matrixWorld.elements[12]).toBe(5)
    // Not visited yet: the flame keeps its old matrix until the next walk.
    expect(flame.matrixWorld.elements[12]).toBe(0)
    updateWorldMatrices(scene)
    expect(flame.matrixWorld.elements[12]).toBe(5)
    expect(flame.matrixWorld.elements[13]).toBe(2)
    const twin = flame.clone()
    copy.add(twin)
    scene.updateMatrixWorld(true)
    expect(Array.from(flame.matrixWorld.elements)).toEqual(Array.from(twin.matrixWorld.elements))
  })
})

describe('SceneScan', () => {
  it('gathers visible meshes and lights in scene order, like traverseVisible', () => {
    const scene = new Scene()
    const hidden = new Group()
    hidden.visible = false
    hidden.add(new Mesh(), new PointLight())
    const a = new Mesh()
    const sun = new DirectionalLight()
    const lamp = new PointLight()
    const b = new Mesh()
    scene.add(a, hidden, sun, lamp, b)
    const scan = new SceneScan()
    scan.update(scene)
    const expected: Object3D[] = []
    scene.traverseVisible((o) => { if ((o as Mesh).isMesh) expected.push(o) })
    expect(scan.meshes).toEqual(expected)
    expect(scan.directional).toEqual([sun])
    expect(scan.pointAndSpot).toEqual([lamp])
    const sig = scan.signature
    scan.update(scene)
    expect(scan.signature).toBe(sig)
    b.visible = false
    scan.update(scene)
    expect(scan.signature).not.toBe(sig)
    expect(scan.meshes).toEqual([a])
  })
})

describe('objects with their own matrix rules', () => {
  it('terrain parts get the same world matrices as with three, and are found by the scan', async () => {
    const { TerrainView } = await import('../terrain/view')
    const make = () => {
      const scene = new Scene()
      const entity = new Group()
      entity.position.set(12, 3, -7)
      const view = new TerrainView({ url: (p) => p })
      entity.add(view.object)
      scene.add(entity)
      return { scene, entity, view }
    }
    const a = make()
    const b = make()
    a.scene.updateMatrixWorld()
    const scan = new SceneScan()
    scan.update(b.scene)
    const parts = (v: { object: Object3D }) => { const out: Object3D[] = []; v.object.traverse((o) => out.push(o)); return out }
    const pa = parts(a.view)
    const pb = parts(b.view)
    expect(pb.length).toBeGreaterThan(3)
    same(pa, pb)
    expect(pb.every((o) => o.matrixWorld.elements[12] === 12)).toBe(true)
    expect(scan.meshes).toContain(pb.find((o) => o.name === 'Terrain ground'))
    // The entity moves: the terrain follows on the next walk.
    a.entity.position.x = 40
    b.entity.position.x = 40
    a.scene.updateMatrixWorld()
    scan.update(b.scene)
    same(pa, pb)
    expect(pb.every((o) => o.matrixWorld.elements[12] === 40)).toBe(true)
  })
})
