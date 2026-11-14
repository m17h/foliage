import { describe, expect, it } from 'vitest'
import { BoxGeometry, InstancedMesh, Mesh, MeshStandardMaterial, PerspectiveCamera, PointLight, Scene } from 'three'
import { CrowdRenderer } from './crowd'
import { SceneScan } from './scan'

function world(n = 12) {
  const scene = new Scene()
  const geometry = new BoxGeometry()
  const material = new MeshStandardMaterial({ color: '#c08040' })
  const meshes: Mesh[] = []
  for (let i = 0; i < n; i++) {
    const mesh = new Mesh(geometry, material)
    mesh.position.set(i * 2, 0, 0)
    scene.add(mesh)
    meshes.push(mesh)
  }
  for (let i = 0; i < 20; i++) {
    const light = new PointLight()
    light.position.set(i * 3, 2, 0)
    scene.add(light)
  }
  const camera = new PerspectiveCamera()
  camera.position.set(0, 5, 20)
  camera.updateMatrixWorld()
  return { scene, meshes, camera }
}

const batchOf = (crowd: CrowdRenderer) => crowd.group.children.find((c) => (c as InstancedMesh).isInstancedMesh && c.visible) as InstancedMesh

describe('CrowdRenderer', () => {
  it('draws the same with the frame scan as with its own walk', () => {
    const a = world()
    const b = world()
    const own = new CrowdRenderer(a.scene, a.scene)
    const scanned = new CrowdRenderer(b.scene, b.scene)
    a.scene.updateMatrixWorld()
    const scan = new SceneScan()
    scan.update(b.scene, scanned.group)
    own.begin(a.camera)
    scanned.begin(b.camera, scan)
    expect(scanned.stats.batches).toBe(own.stats.batches)
    expect(scanned.stats.instanced).toBe(own.stats.instanced)
    expect(scanned.stats.lightsOn).toBe(own.stats.lightsOn)
    expect(Array.from(batchOf(scanned).instanceMatrix.array)).toEqual(Array.from(batchOf(own).instanceMatrix.array))
    // Lights past the budget are the same ones.
    const off = (s: Scene) => s.children.filter((c) => (c as PointLight).isPointLight && !c.visible).map((c) => c.position.x)
    expect(off(b.scene)).toEqual(off(a.scene))
    own.end()
    scanned.end()
    expect(a.meshes.every((m) => m.visible)).toBe(true)
  })

  it('copies instance matrices only when something moved', () => {
    const { scene, meshes, camera } = world()
    const crowd = new CrowdRenderer(scene, scene)
    const scan = new SceneScan()
    const frame = () => {
      scan.update(scene, crowd.group)
      crowd.begin(camera, scan)
      const batch = batchOf(crowd)
      const version = batch.instanceMatrix.version
      crowd.end()
      return { batch, version }
    }
    const first = frame()
    const still = frame()
    expect(still.version).toBe(first.version)
    meshes[3]!.position.y = 4
    const moved = frame()
    expect(moved.version).toBeGreaterThan(still.version)
    expect(moved.batch.instanceMatrix.array[3 * 16 + 13]).toBe(4)
    // Membership changes refill too.
    meshes[5]!.visible = false
    const fewer = frame()
    expect(fewer.batch.count).toBe(11)
    expect(fewer.version).toBeGreaterThan(moved.version)
  })
})
