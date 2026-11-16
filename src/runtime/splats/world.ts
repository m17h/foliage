/**
 * A splat as a place to stand in: its collision in physics (one Rapier
 * trimesh per chunk on a static body, hand-made blockers as boxes), rays and
 * ground queries against it without physics (the editor, game code), its
 * footstep surfaces and the light probes made from it.
 *
 * Frames: the stored meshes are in the frame they were built in; `rel`
 * (current fix x inverse built fix, see shared/splat/collision/make.ts) puts
 * them in the object's local frame, the object's world matrix in the world.
 * Physics bodies made by `attachStatic` follow only position, so the
 * trimesh vertices carry the object's rotation and scale; they are rebuilt
 * when those change.
 */
import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Vector3, type Object3D } from 'three'
import type { RayHit } from '@shared/splat/collision/bvh'
import { probeAt } from '@shared/splat/collision/probes'
import { applyPoint, relativeFix, uniformScale } from '@shared/splat/collision/make'
import { splatFixMatrix, type SplatComponent } from '@shared/splat/component'
import type { BodyImpl, PhysicsEntity, PhysicsWorld } from '../physics/world'
import type { SplatCollisionAssets, SplatCollisionData } from './assets'

export interface SplatWorldServices {
  /** Physics (Play); null in the editor (rays only). */
  physics: PhysicsWorld | null
  assets: SplatCollisionAssets
  warn(message: string): void
}

export interface SplatHit {
  point: Vector3
  normal: Vector3
  distance: number
}

const _m = new Matrix4()
const _inv = new Matrix4()
const _a = new Vector3()
const _b = new Vector3()

/** Every live splat world of a physics world (game code and behaviors find them through it). */
const byPhysics = new WeakMap<object, Set<SplatWorld>>()

export function splatWorldsOf(physics: object | null | undefined): ReadonlySet<SplatWorld> {
  return (physics && byPhysics.get(physics)) || EMPTY
}
const EMPTY: ReadonlySet<SplatWorld> = new Set()

export class SplatWorld {
  body: BodyImpl | null = null
  data: SplatCollisionData | null = null
  /** Resolves when the collision has loaded (or is known to be missing). */
  ready: Promise<void>
  private resolveReady: () => void = () => {}
  private colliders: RAPIER.Collider[] = []
  private rel = new Matrix4()
  private relInv = new Matrix4()
  /** The object's world matrix the colliders were made for. */
  private builtFor = new Matrix4()
  private disposed = false
  private unlisten: () => void = () => {}
  private readonly listeners = new Set<() => void>()

  constructor(
    readonly entity: PhysicsEntity,
    public component: SplatComponent,
    private readonly services: SplatWorldServices,
  ) {
    this.ready = new Promise((r) => (this.resolveReady = r))
    const physics = services.physics
    if (physics) {
      let set = byPhysics.get(physics)
      if (!set) byPhysics.set(physics, (set = new Set()))
      set.add(this)
    }
    this.updateRel()
    this.unlisten = services.assets.onChange((file) => {
      if (file === this.component.file) void this.load()
    })
  }

  get object3D(): Object3D {
    return this.entity.object3D
  }

  /** Collision in use (loaded and not turned off). */
  get solid(): boolean {
    return this.component.collision !== false && !!this.data?.playerBVH
  }

  /** Physics body and the first load. */
  start(): void {
    if (this.services.physics && !this.body) this.body = this.services.physics.attachStatic(this.entity)
    void this.load()
  }

  /** Calls `fn` whenever the collision (re)loads. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private async load(): Promise<void> {
    const file = this.component.file
    const data = await this.services.assets.get(file)
    if (this.disposed || file !== this.component.file) return
    this.data = data
    this.updateRel()
    this.rebuild()
    this.resolveReady()
    for (const l of this.listeners) l()
  }

  /** The component changed (inspector, game code): refit to a new fix, file or switch. */
  setComponent(component: SplatComponent): void {
    const fileChanged = component.file !== this.component.file
    this.component = component
    this.updateRel()
    if (fileChanged) void this.load()
    else this.rebuild()
  }

  private updateRel(): void {
    const fix = splatFixMatrix(this.component)
    const m = this.data?.source === 'collider' || !this.data?.builtFix ? fix : relativeFix(fix, this.data.builtFix)
    this.rel.fromArray(m)
    this.relInv.copy(this.rel).invert()
  }

  /** Stored frame -> the object's local frame (the current fix after the one it was built with). */
  localMatrix(out: Matrix4 = new Matrix4()): Matrix4 {
    return out.copy(this.rel)
  }

  /** Stored frame -> world. */
  toWorld(out: Matrix4 = new Matrix4()): Matrix4 {
    this.object3D.updateWorldMatrix(true, false)
    return out.multiplyMatrices(this.object3D.matrixWorld, this.rel)
  }

  /** Rebuilds the physics colliders when the object turned or was scaled (call each frame or before stepping; cheap otherwise). */
  flush(): void {
    if (!this.body || !this.data) return
    this.object3D.updateWorldMatrix(true, false)
    const m = this.object3D.matrixWorld
    // Position alone is followed by the body.
    const e = m.elements, f = this.builtFor.elements
    let same = true
    for (let i = 0; i < 11; i++) if (Math.abs(e[i]! - f[i]!) > 1e-6) same = false
    if (!same) this.rebuild()
  }

  private rebuild(): void {
    const physics = this.services.physics
    if (!physics || !this.body) return
    for (const c of this.colliders) physics.removeShape(c)
    this.colliders = []
    const data = this.data
    if (!data || this.component.collision === false) return
    this.object3D.updateWorldMatrix(true, false)
    this.builtFor.copy(this.object3D.matrixWorld)
    // World rotation and scale only (the body carries the position).
    _m.copy(this.object3D.matrixWorld).setPosition(0, 0, 0).multiply(this.rel)
    const e = _m.elements
    const mirrored = _m.determinant() < 0
    for (const chunk of data.player) {
      const p = chunk.positions
      const v = new Float32Array(p.length)
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!
        v[i] = e[0]! * x + e[4]! * y + e[8]! * z
        v[i + 1] = e[1]! * x + e[5]! * y + e[9]! * z
        v[i + 2] = e[2]! * x + e[6]! * y + e[10]! * z
      }
      let idx = chunk.indices
      if (mirrored) {
        idx = new Uint32Array(chunk.indices)
        for (let i = 0; i < idx.length; i += 3) {
          const t = idx[i + 1]!
          idx[i + 1] = idx[i + 2]!
          idx[i + 2] = t
        }
      }
      const desc = RAPIER.ColliderDesc.trimesh(v, idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      if (!desc) continue
      desc.setFriction(0.8)
      this.colliders.push(physics.addShape(this.body, desc))
    }
    // Blockers (settings, in the file's frame): boxes turned about up.
    const fix = splatFixMatrix(this.component)
    const k = uniformScale(fix)
    _inv.copy(this.object3D.matrixWorld)
    const ws = new Vector3().setFromMatrixScale(_inv)
    const origin = this.body.raw.translation()
    for (const b of data.file?.settings.blockers ?? []) {
      const local = applyPoint(fix, b.center)
      _a.set(local[0], local[1], local[2]).applyMatrix4(this.object3D.matrixWorld)
      const hx = (b.size[0] * k * ws.x) / 2, hy = (b.size[1] * k * ws.y) / 2, hz = (b.size[2] * k * ws.z) / 2
      const desc = RAPIER.ColliderDesc.cuboid(Math.max(0.01, hx), Math.max(0.01, hy), Math.max(0.01, hz))
      const turn = ((b.turn ?? 0) * Math.PI) / 180
      desc.setTranslation(_a.x - origin.x, _a.y - origin.y, _a.z - origin.z)
      if (turn) desc.setRotation({ x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) })
      desc.setFriction(0.8)
      this.colliders.push(physics.addShape(this.body, desc))
    }
    physics.wakeAll()
  }

  /** Number of colliders in physics and the triangles behind them. */
  counts(): { colliders: number; triangles: number } {
    return { colliders: this.colliders.length, triangles: (this.data?.player ?? []).reduce((n, c) => n + c.indices.length / 3, 0) }
  }

  // --- queries (world space) --------------------------------------------------------------

  /** The nearest surface along a world ray, against the walking mesh or (`camera`) the smoother camera mesh. */
  raycast(origin: Vector3, direction: Vector3, maxDistance = Infinity, which: 'player' | 'camera' = 'player'): SplatHit | null {
    const data = this.data
    if (!data || this.component.collision === false) return null
    const bvh = which === 'camera' ? data.cameraBVH : data.playerBVH
    if (!bvh) return null
    this.toWorld(_m)
    _inv.copy(_m).invert()
    _a.copy(origin).applyMatrix4(_inv)
    _b.copy(origin).add(direction).applyMatrix4(_inv).sub(_a)
    const scale = _b.length() / (direction.length() || 1)
    const hit: RayHit | null = bvh.raycast(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, Number.isFinite(maxDistance) ? maxDistance * scale : Infinity)
    if (!hit) return null
    const point = new Vector3(hit.point[0], hit.point[1], hit.point[2]).applyMatrix4(_m)
    const normal = new Vector3(hit.normal[0], hit.normal[1], hit.normal[2]).transformDirection(_m)
    return { point, normal, distance: point.distanceTo(origin) }
  }

  /** The ground straight below a world point (the first surface going down from `from`), within `depth` metres. */
  groundBelow(x: number, from: number, z: number, depth = 50): SplatHit | null {
    return this.raycast(_a.set(x, from, z).clone(), new Vector3(0, -1, 0), depth)
  }

  /** Is the world point inside the splat's collision box (with `margin` metres)? */
  contains(point: Vector3, margin = 0): boolean {
    const bounds = this.data?.file?.bounds ?? (this.data?.player[0] ? { min: this.data.player[0].min, max: this.data.player[0].max } : null)
    if (!bounds) return false
    this.toWorld(_m)
    _inv.copy(_m).invert()
    _a.copy(point).applyMatrix4(_inv)
    const k = margin / Math.max(1e-6, _m.getMaxScaleOnAxis())
    return (
      _a.x >= bounds.min[0] - k && _a.x <= bounds.max[0] + k &&
      _a.y >= bounds.min[1] - k && _a.y <= bounds.max[1] + k &&
      _a.z >= bounds.min[2] - k && _a.z <= bounds.max[2] + k
    )
  }

  /** The footstep surface at a world point: a painted region, else the component's (default "stone"). */
  surfaceAt(point: Vector3): string {
    const regions = this.data?.file?.settings.surfaces ?? []
    if (regions.length) {
      const fix = splatFixMatrix(this.component)
      // World -> object local -> file frame.
      this.object3D.updateWorldMatrix(true, false)
      _inv.copy(this.object3D.matrixWorld).invert()
      _a.copy(point).applyMatrix4(_inv)
      _m.fromArray(fix).invert()
      _a.applyMatrix4(_m)
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i]!
        if (Math.abs(_a.x - r.center[0]) <= r.size[0] / 2 && Math.abs(_a.y - r.center[1]) <= r.size[1] / 2 && Math.abs(_a.z - r.center[2]) <= r.size[2] / 2) return r.surface
      }
    }
    return this.component.surface ?? 'stone'
  }

  /** The light-probe SH (27 floats, three.js order, linear radiance) at a world point, or null without probes. */
  lightAt(point: Vector3, out: Float32Array = new Float32Array(27)): Float32Array | null {
    const probes = this.data?.probes
    if (!probes) return null
    this.toWorld(_m)
    _inv.copy(_m).invert()
    _a.copy(point).applyMatrix4(_inv)
    probeAt(probes, _a.x, _a.y, _a.z, out)
    // The probes' directions are in the stored frame: turn the first band into the world.
    const r = _m.clone().setPosition(0, 0, 0)
    const s = r.getMaxScaleOnAxis()
    if (Math.abs(r.elements[0]! / s - 1) > 1e-4 || Math.abs(r.elements[5]! / s - 1) > 1e-4) rotateSH1(out, r.multiplyScalar(1 / s))
    return out
  }

  /** The floor found when the collision was built, in the world: a point on it and its up. */
  floor(): { point: Vector3; up: Vector3 } | null {
    const f = this.data?.file?.floor
    if (!f) return null
    this.toWorld(_m)
    return {
      point: new Vector3(f.up[0] * f.height, f.up[1] * f.height, f.up[2] * f.height).applyMatrix4(_m),
      up: new Vector3(f.up[0], f.up[1], f.up[2]).transformDirection(_m),
    }
  }

  /** A project file changed: when it is this splat's collision, it reloads (and physics with it). */
  fileChanged(path: string): void {
    this.services.assets.invalidate(path)
  }

  dispose(): void {
    this.disposed = true
    this.unlisten()
    const physics = this.services.physics
    if (physics) {
      byPhysics.get(physics)?.delete(this)
      if (this.body && physics.bodies.has(this.body)) {
        for (const c of this.colliders) physics.removeShape(c)
        physics.detach(this.body)
      }
    }
    this.colliders = []
    this.body = null
    this.resolveReady()
  }
}

/** Rotates the first SH band (y, z, x order in three.js) by a pure rotation; the second band is left (small, slow-varying). */
function rotateSH1(sh: Float32Array, m: Matrix4): void {
  const e = m.elements
  for (let c = 0; c < 3; c++) {
    const y = sh[1 * 3 + c]!, z = sh[2 * 3 + c]!, x = sh[3 * 3 + c]!
    const nx = e[0]! * x + e[4]! * y + e[8]! * z
    const ny = e[1]! * x + e[5]! * y + e[9]! * z
    const nz = e[2]! * x + e[6]! * y + e[10]! * z
    sh[1 * 3 + c] = ny
    sh[2 * 3 + c] = nz
    sh[3 * 3 + c] = nx
  }
}

/** The nearest hit among every splat world of a game (walking mesh or camera mesh). */
export function splatRaycast(physics: object | null | undefined, origin: Vector3, direction: Vector3, maxDistance = Infinity, which: 'player' | 'camera' = 'player'): (SplatHit & { world: SplatWorld }) | null {
  let best: (SplatHit & { world: SplatWorld }) | null = null
  for (const w of splatWorldsOf(physics)) {
    const hit = w.raycast(origin, direction, best ? best.distance : maxDistance, which)
    if (hit && (!best || hit.distance < best.distance)) best = { ...hit, world: w }
  }
  return best
}
