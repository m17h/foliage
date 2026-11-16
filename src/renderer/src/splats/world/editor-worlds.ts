/**
 * Splat worlds in the editor: for each object with a `splat` component, its
 * collision (loaded from the files next to the splat, or put there right
 * after a build) for placing things on it (rays from the viewport), Drop to
 * ground, the place brush and stand points; and the collision overlay
 * (walkable ground teal, walls amber) shown while the splat's Collision
 * section asks for it. No physics here: Play has its own.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Matrix4 as ThreeMatrix4,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  type Ray,
  Vector3,
  WireframeGeometry,
} from 'three'
import { normalizeSplat, splatFixMatrix, type SplatComponent } from '@shared/splat/component'
import { SplatWorld } from '@runtime/splats/world'
import { collisionAssetsFor, type SplatCollisionAssets } from '@runtime/splats/assets'
import { SplatLighting, type ShadowCaster } from '@runtime/splats/lighting'
import type { Camera, Object3D } from 'three'
import type { PhysicsEntity } from '@runtime/physics/world'
import type { IpcBridge } from '@shared/ipc'

export interface SplatSurfaceHit {
  point: Vector3
  normal: Vector3
  id: string
  distance: number
}

interface Entry {
  world: SplatWorld
  group: Group
  source: unknown
  overlay: Group | null
  unlisten: () => void
}

/** Overlay colours: what can be walked on, and what blocks. */
const WALK = [0.2, 0.85, 0.75]
const WALL = [0.98, 0.62, 0.25]

/** A geometry of the collision chunks with colours by slope (in the stored frame). */
export function overlayGeometry(world: SplatWorld, which: 'player' | 'camera' = 'player'): BufferGeometry | null {
  const chunks = which === 'camera' ? world.data?.camera : world.data?.player
  if (!chunks?.length) return null
  let nt = 0
  for (const c of chunks) nt += c.indices.length / 3
  const pos = new Float32Array(nt * 9)
  const col = new Float32Array(nt * 9)
  const floor = world.data?.file?.floor
  const up = floor?.up ?? [0, 1, 0]
  // A room seen from above: leave out its ceiling (a big flat level near the top), like a doll's house.
  const ceiling = floor?.levels.filter((l) => l.area >= 0.25 && l.height > 1.8).sort((a, b) => b.height - a.height)[0]
  const cut = ceiling ? floor!.height + ceiling.height - 0.25 : Infinity
  let o = 0
  for (const c of chunks) {
    const p = c.positions
    for (let t = 0; t < c.indices.length; t += 3) {
      const a = c.indices[t]! * 3, b = c.indices[t + 1]! * 3, d = c.indices[t + 2]! * 3
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!
      const vx = p[d]! - p[a]!, vy = p[d + 1]! - p[a + 1]!, vz = p[d + 2]! - p[a + 2]!
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1
      const lift = ((p[a]! + p[b]! + p[d]!) * up[0] + (p[a + 1]! + p[b + 1]! + p[d + 1]!) * up[1] + (p[a + 2]! + p[b + 2]! + p[d + 2]!) * up[2]) / 3
      if (lift > cut) continue
      const facing = (nx * up[0] + ny * up[1] + nz * up[2]) / l
      // Walkable up to 50 degrees; shade by how the face turns so shapes read.
      const walk = facing > 0.64
      const base = walk ? WALK : WALL
      const shade = walk ? 0.7 + 0.3 * facing : 0.55 + 0.45 * Math.abs((nx / l) * 0.6 + (nz / l) * 0.4)
      for (const v of [a, b, d]) {
        pos[o] = p[v]!
        pos[o + 1] = p[v + 1]!
        pos[o + 2] = p[v + 2]!
        col[o] = base[0]! * shade
        col[o + 1] = base[1]! * shade
        col[o + 2] = base[2]! * shade
        o += 3
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos.subarray(0, o), 3))
  g.setAttribute('color', new BufferAttribute(col.subarray(0, o), 3))
  g.computeBoundingSphere()
  return g
}

export class EditorSplatWorlds {
  readonly assets: SplatCollisionAssets
  private readonly entries = new Map<string, Entry>()
  private overlayFor = new Set<string>()
  private unlisten: (() => void) | null = null

  constructor(private readonly options: { url(path: string): string; onChange(): void; warn?(message: string): void }) {
    this.assets = collisionAssetsFor(options.url, options.warn)
    // The app's bridge (absent in tests): collision files written by the AI or another tool reload.
    const bridge = typeof window !== 'undefined' ? (window as unknown as { bridge?: IpcBridge }).bridge : undefined
    if (bridge) {
      this.unlisten = bridge.on('project:fileChanged', (event) => {
        if (!event.isDirectory) this.assets.invalidate(event.path)
      })
    }
  }

  get size(): number {
    return this.entries.size
  }

  ids(): string[] {
    return [...this.entries.keys()]
  }

  world(id: string): SplatWorld | null {
    return this.entries.get(id)?.world ?? null
  }

  /** Creates, updates or removes the splat world of entity `id`. */
  apply(id: string, group: Group, component: unknown): void {
    const entry = this.entries.get(id)
    if (!component) {
      if (entry) this.remove(id)
      return
    }
    if (entry && entry.source === component) return
    const value = normalizeSplat(component)
    if (!value) {
      if (entry) this.remove(id)
      return
    }
    if (entry && entry.group === group) {
      entry.source = component
      entry.world.setComponent(value)
      this.refreshOverlay(id)
      return
    }
    if (entry) this.remove(id)
    const fake = { id, name: id, object3D: group, active: true, destroyed: false, api: null } as unknown as PhysicsEntity
    const world = new SplatWorld(fake, value as SplatComponent, { physics: null, assets: this.assets, warn: (m) => this.options.warn?.(m) })
    const next: Entry = { world, group, source: component, overlay: null, unlisten: () => {} }
    next.unlisten = world.onChange(() => {
      this.refreshOverlay(id)
      this.options.onChange()
    })
    this.entries.set(id, next)
    world.start()
  }

  remove(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.clearOverlay(entry)
    entry.unlisten()
    entry.world.dispose()
    this.entries.delete(id)
  }

  /** Which splats show their collision overlay. */
  setOverlay(ids: Iterable<string>): void {
    const next = new Set(ids)
    const changed = next.size !== this.overlayFor.size || [...next].some((id) => !this.overlayFor.has(id))
    if (!changed) return
    this.overlayFor = next
    for (const id of this.entries.keys()) this.refreshOverlay(id)
    this.options.onChange()
  }

  overlayShown(id: string): boolean {
    return this.overlayFor.has(id)
  }

  private clearOverlay(entry: Entry): void {
    if (!entry.overlay) return
    entry.group.remove(entry.overlay)
    entry.overlay.traverse((o) => {
      const m = o as Mesh
      m.geometry?.dispose()
      ;(m.material as MeshBasicMaterial | undefined)?.dispose?.()
    })
    entry.overlay = null
  }

  private refreshOverlay(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.clearOverlay(entry)
    if (!this.overlayFor.has(id) || entry.world.component.collision === false) return
    const geometry = overlayGeometry(entry.world)
    if (!geometry) return
    const group = new Group()
    group.name = 'Splat collision overlay'
    group.userData.editorOnly = true
    entry.world.localMatrix(group.matrix)
    group.matrixAutoUpdate = false
    const fill = new Mesh(
      geometry,
      new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    )
    fill.renderOrder = 10
    const lines = new LineSegments(new WireframeGeometry(geometry), new LineBasicMaterial({ color: 0xe8fffb, transparent: true, opacity: 0.12, depthWrite: false }))
    lines.renderOrder = 11
    for (const o of [fill, lines]) {
      o.userData.editorOnly = true
      o.raycast = () => {}
      group.add(o)
    }
    // Hand-made blockers (settings, in the file's frame): their outlines.
    const blockers = entry.world.data?.file?.settings.blockers ?? []
    if (blockers.length) {
      const toLocal = new ThreeMatrix4().fromArray(splatFixMatrix(entry.world.component))
      const relInv = entry.world.localMatrix().invert()
      for (const b of blockers) {
        const box = new LineSegments(new EdgesGeometry(new BoxGeometry(b.size[0], b.size[1], b.size[2])), new LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9, depthWrite: false }))
        box.matrixAutoUpdate = false
        const turn = new ThreeMatrix4().makeRotationY(((b.turn ?? 0) * Math.PI) / 180)
        box.matrix.copy(relInv).multiply(toLocal).multiply(new ThreeMatrix4().makeTranslation(b.center[0], b.center[1], b.center[2])).multiply(turn)
        box.userData.editorOnly = true
        box.raycast = () => {}
        box.renderOrder = 12
        group.add(box)
      }
    }
    entry.group.add(group)
    entry.overlay = group
    group.updateMatrixWorld(true)
  }

  /** The nearest splat collision along a world ray (objects in `exclude` are seen through). */
  raycast(ray: Ray, exclude?: ReadonlySet<string>, visible?: (id: string) => boolean): SplatSurfaceHit | null {
    let best: SplatSurfaceHit | null = null
    for (const [id, entry] of this.entries) {
      if (exclude?.has(id) || (visible && !visible(id))) continue
      const hit = entry.world.raycast(ray.origin, ray.direction, best ? best.distance : 1e5)
      if (hit && (!best || hit.distance < best.distance)) best = { point: hit.point, normal: hit.normal, id, distance: hit.distance }
    }
    return best
  }

  private lighting: SplatLighting | null = null

  /**
   * Before each render: light for meshes inside splats (focused on the
   * scene's player, else the middle of the view) and contact shadows under
   * characters and models, as in Play.
   */
  prepare(camera: Camera, root: Object3D, views: ReadonlyMap<string, { group: Object3D; entity: { components: Record<string, unknown> } }>): void {
    if (!this.entries.size) {
      if (this.lighting) {
        this.lighting.dispose()
        this.lighting = null
      }
      return
    }
    if (!this.lighting) {
      this.lighting = new SplatLighting()
      root.add(this.lighting.root)
    } else if (this.lighting.root.parent !== root) root.add(this.lighting.root)
    let focus: Vector3 | null = null
    const casters: ShadowCaster[] = []
    for (const view of views.values()) {
      const c = view.entity.components as { model?: unknown; behaviors?: Record<string, unknown> }
      const b = c.behaviors ?? {}
      const character = 'ThirdPersonCharacter' in b || 'FirstPersonCharacter' in b || 'Enemy' in b || 'Companion' in b || 'Wanderer' in b
      if (!focus && ('ThirdPersonCharacter' in b || 'FirstPersonCharacter' in b)) focus = view.group.getWorldPosition(new Vector3()).add(new Vector3(0, 1, 0))
      if (c.model) casters.push({ object: view.group, radius: character ? 0.38 : 0.5 })
    }
    if (!focus) focus = camera.getWorldPosition(new Vector3()).add(camera.getWorldDirection(new Vector3()).multiplyScalar(4))
    this.lighting.update(this.ids().map((id) => this.entries.get(id)!.world), focus, casters, 0)
  }

  dispose(): void {
    this.lighting?.dispose()
    this.lighting = null
    this.unlisten?.()
    for (const id of [...this.entries.keys()]) this.remove(id)
  }
}
