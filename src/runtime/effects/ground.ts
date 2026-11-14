/**
 * Where the ground is, for particles that collide or fade into it and for
 * weather: the terrain's height (exact, per particle) and the floor under an
 * effect (a ray down through the scene's meshes, cached per effect, so a
 * campfire on a wooden deck stops its embers on the deck).
 */
import { Raycaster, Vector3, type Mesh, type Object3D } from 'three'
import type { TerrainView } from '../terrain/view'
import type { GroundFn } from './sim'

const _origin = new Vector3()
const DOWN = new Vector3(0, -1, 0)

export class SceneGround {
  private terrains: { view: TerrainView; object: Object3D }[] = []
  private stale = true
  private readonly raycaster = new Raycaster()

  constructor(private readonly root: Object3D) {
    this.raycaster.far = 200
  }

  /** Call when entities changed (terrains added or removed). */
  invalidate(): void {
    this.stale = true
  }

  private collect(): void {
    if (!this.stale) return
    this.stale = false
    this.terrains = []
    this.root.traverse((object) => {
      const view = object.userData.terrainView as TerrainView | undefined
      if (view) this.terrains.push({ view, object })
    })
  }

  get hasTerrain(): boolean {
    this.collect()
    return this.terrains.length > 0
  }

  /** Terrain height at a world point, or null off every terrain. */
  heightAt = (x: number, z: number): number | null => {
    this.collect()
    let best: number | null = null
    for (const t of this.terrains) {
      if (!t.object.visible) continue
      const data = t.view.terrainData
      if (!data) continue
      t.object.getWorldPosition(_origin)
      const lx = x - _origin.x
      const lz = z - _origin.z
      if (Math.abs(lx) > data.half || Math.abs(lz) > data.half) continue
      const h = data.heightAt(lx, lz) + _origin.y
      if (best === null || h > best) best = h
    }
    return best
  }

  /** Height of the first surface under a world point (meshes and terrains), or null. */
  floorBelow(x: number, y: number, z: number, ignore?: Object3D): number | null {
    this.raycaster.set(_origin.set(x, y + 0.25, z), DOWN)
    const hits = this.raycaster.intersectObject(this.root, true)
    for (const hit of hits) {
      const object = hit.object as Mesh
      if (object.userData.effectPart || (ignore && isUnder(object, ignore) && hit.distance < 0.05)) continue
      return hit.point.y
    }
    return null
  }

  /**
   * A ground function for an effect at (x, y, z): near the effect, the
   * floor under it (or the terrain if higher); farther away, the terrain
   * (or that floor's height).
   */
  groundFor(x: number, y: number, z: number, reach: number): GroundFn {
    const floor = this.floorBelow(x, y, z)
    const hasTerrain = this.hasTerrain
    const r2 = reach * reach
    return (px, pz) => {
      const t = hasTerrain ? this.heightAt(px, pz) : null
      const dx = px - x
      const dz = pz - z
      if (floor !== null && dx * dx + dz * dz <= r2) return t !== null ? Math.max(t, floor) : floor
      return t ?? floor
    }
  }
}

function isUnder(object: Object3D, ancestor: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (o === ancestor) return true
  return false
}
