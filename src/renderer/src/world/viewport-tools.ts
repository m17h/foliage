/**
 * World-building tools inside the 3D viewport, driven by ViewportEngine:
 *
 *   - surfaces: what is under a point or below an object (terrain heights
 *     exactly, Shapes and models by their triangles)
 *   - standing things on surfaces: new objects, drops from Assets, "Drop to
 *     ground", optionally leaning with the slope
 *   - moving: Shift (or "Stick to surfaces") slides the selection along the
 *     surface under the pointer; sides snap to nearby objects so walls and
 *     floors click together (Ctrl moves freely); the distance moved and what
 *     it snapped to show next to the pointer
 *   - the place brush: paints reusable objects, models or Shapes onto any
 *     surface with spacing, random turn and size; Shift erases
 *   - align, distribute, repeat, random turn and size for a selection
 */
import { Box3, Sphere, BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Matrix3, Matrix4, Plane, Quaternion, Ray, Raycaster, Vector3, type Mesh } from 'three'
import { createEmptyScene, type Entity, type SceneDoc, type Transform, type Vec3 } from '@shared/scene'
import { addEntity, descendantsOf, duplicateEntities, findEntity, generateEntityId, removeEntities, topLevelOnly, updateEntity } from '@shared/scene-ops'
import { copyOfEntity, isObjectPath } from '@shared/objects/format'
import { alignOffsets, distributeOffsets, random, randomSize, randomTurn, repeatOffsets, scatterPoints, snapBoxToBoxes, type AlignEdge, type Box, type RepeatOptions } from '@shared/objects/place'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { toast } from '@/components/ui'
import type { SceneSync } from '../viewport/engine/sceneSync'
import { SceneSync as Staging } from '../viewport/engine/sceneSync'
import type { Picker } from '../viewport/engine/picking'
import type { CameraController } from '../viewport/engine/cameraController'
import type { DragEntity } from '../viewport/engine/gizmoDrag'
import { isTerrainPart } from '@/terrain/terrain-views'
import { entitiesFor, materializeObject, sourceLabel } from './actions'
import { ensureObjects } from './library'
import { placingStore } from './placing-store'
import { localFromWorld, localMatrix, worldMatrix } from './transforms'
import { hintStore } from './hint'
import { hiddenStore } from './hidden'

export interface WorldHost {
  readonly sync: SceneSync
  readonly picker: Picker
  readonly controller: CameraController
  readonly previewGroup: Group
  flat(): boolean
  size(): { width: number; height: number }
  requestRender(): void
  /** Helpers (icons) follow what is shown after hiding in the editor. */
  refresh?(): void
}

export interface SurfaceHit {
  point: Vector3
  normal: Vector3
  /** Entity hit (null: the ground grid). */
  id: string | null
  distance: number
}

let current: WorldTools | null = null

/** The world tools of the viewport on screen, if any. */
export function worldViewport(): WorldTools | null {
  return current
}

const UP = new Vector3(0, 1, 0)
const _box = new Box3()
const _m = new Matrix4()
const _n = new Matrix3()
const _q = new Quaternion()
const _v = new Vector3()
const _ground = new Plane(new Vector3(0, 1, 0), 0)
/** Pixels within which a moving object's side snaps to another's. */
const SNAP_PX = 10
/** The name of a brushed set that mixes more than two kinds of things. */
const BRUSH_GROUP = 'Painted objects'

/** A brushed set: a top-level group the brush paints into, one per mix of things it places. */
function isPaintedSet(e: Entity): boolean {
  return e.parent === null && (e.components as Record<string, unknown>).paintedGroup === true
}

function sourcesKey(sources: readonly string[]): string {
  return [...new Set(sources)].sort().join('|')
}

/** "Barrel", "Barrel and Crate", or "Painted objects". */
function setName(sources: readonly string[]): string {
  const names = [...new Set(sources.map(sourceLabel))]
  if (names.length === 1) return names[0]!
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return BRUSH_GROUP
}

interface MoveSession {
  entities: DragEntity[]
  moving: Set<string>
  /** World bounds of each moving entity at the start. */
  boxes: Box[]
  /** World matrices at the start. */
  worlds: Matrix4[]
  /** Boxes it can snap to, and whose they are. */
  others: Box[]
  owners: string[]
  base: SceneDoc
}

interface Stroke {
  erase: boolean
  rng: () => number
  existing: [number, number][]
  placed: number
  removed: number
  last: Vector3
  groupId: string | null
  exclude: Set<string>
}

function toBox(box: Box3): Box {
  return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] }
}

export class WorldTools {
  private readonly raycaster = new Raycaster()
  private readonly meshes: Mesh[] = []
  private move: MoveSession | null = null
  private stroke: Stroke | null = null
  private readonly ring: LineLoop
  /** Bounds of each place source at size 1 (for standing it on a surface). */
  private readonly measured = new Map<string, Box | null>()
  private staging: Staging | null = null
  private preview: { sync: Staging; path: string; ready: boolean } | null = null

  /** The viewport this works in (overlays such as the sound ring read its camera and size). */
  get view(): WorldHost {
    return this.host
  }

  constructor(private readonly host: WorldHost) {
    current = this
    const points: number[] = []
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2
      points.push(Math.cos(a), 0, Math.sin(a))
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
    this.ring = new LineLoop(geometry, new LineBasicMaterial({ color: 0x8fd16a, depthTest: false, transparent: true, opacity: 0.95 }))
    this.ring.renderOrder = 1000
    this.ring.visible = false
    host.previewGroup.add(this.ring)
    // Locked objects cannot be picked in the viewport (they still show).
    host.picker.ignore = (id) => this.isLocked(id)
    // Hidden in the editor only (H, the eye in Objects): not drawn or picked here (world/hidden.ts).
    const applyHidden = () => {
      if (host.sync.setEditorHidden(hiddenStore.getState().ids)) host.refresh?.()
      host.requestRender()
    }
    this.offHidden = hiddenStore.subscribe(applyHidden)
    applyHidden()
  }

  private readonly offHidden: () => void

  dispose(): void {
    if (current === this) current = null
    this.offHidden()
    this.ring.removeFromParent()
    this.ring.geometry.dispose()
    ;(this.ring.material as LineBasicMaterial).dispose()
    this.clearPreview()
    this.staging?.dispose()
    this.host.picker.ignore = null
  }

  /** Frames everything in view by its bounds (the editing view of a reusable object opens this way). */
  frameContent(): boolean {
    const box = new Box3()
    this.host.sync.root.updateMatrixWorld(true)
    if (!this.host.sync.contentBounds(box) || box.isEmpty()) return false
    const sphere = box.getBoundingSphere(new Sphere())
    // A margin around it, so it does not touch the edges.
    sphere.radius = Math.max(0.5, sphere.radius) * 1.35
    this.host.controller.frame(sphere, true)
    this.host.requestRender()
    return true
  }

  /** Locked: the object or one of its parents has `locked: true` (Objects panel, viewport menu). */
  isLocked(id: string): boolean {
    const doc = sceneStore.getState().doc
    if (!doc) return false
    for (let e = findEntity(doc, id); e; e = e.parent ? findEntity(doc, e.parent) : undefined) if ((e.components as Record<string, unknown>).locked === true) return true
    return false
  }

  /**
   * What a click on an entity selects: a part of a copy selects the whole
   * copy, unless that copy (or one of its parts) is selected already; then
   * the part itself. Inside a brushed set the set comes first, then the item.
   * `whole`: always the copy (marquee).
   */
  selectTarget(id: string, whole = false): string {
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) return id
    let root: string | null = null
    for (let at = id.indexOf('/'); at > 0; at = id.indexOf('/', at + 1)) {
      const prefix = id.slice(0, at)
      const e = findEntity(doc, prefix)
      if (e && copyOfEntity(e)) {
        root = prefix
        break
      }
    }
    // An item of a brushed set (or a part of one): the whole set first, then the item, then the part.
    const item = root ?? id
    const parentId = findEntity(doc, item)?.parent ?? null
    const parent = parentId ? findEntity(doc, parentId) : undefined
    const set = parent && isPaintedSet(parent) ? parent.id : null
    if (whole) return root ?? id
    const inSet = (s: string) => {
      for (let e = findEntity(doc, s.includes('/') ? s.slice(0, s.indexOf('/')) : s); e; e = e.parent ? findEntity(doc, e.parent) : undefined) if (e.id === set) return true
      return false
    }
    if (set && !store.selection.some(inSet)) return set
    if (!root) return id
    const inside = store.selection.some((s) => s === root || s.startsWith(`${root}/`))
    return inside ? id : root
  }

  // --- surfaces -------------------------------------------------------------------------------

  /** The nearest surface along a ray: terrain, Shapes, models. `exclude`: entity ids to see through. */
  surface(ray: Ray, exclude?: ReadonlySet<string>): SurfaceHit | null {
    let best: SurfaceHit | null = null
    const sync = this.host.sync
    for (const id of sync.terrains.ids()) {
      if (exclude?.has(id) || !sync.isEffectivelyVisible(id)) continue
      const view = sync.terrains.view(id)
      const data = view?.terrainData
      if (!view || !data) continue
      view.toLocal(ray.origin, _v)
      const hit = data.raycast(_v.x, _v.y, _v.z, ray.direction.x, ray.direction.y, ray.direction.z, 1e5)
      if (!hit || (best && hit.distance >= best.distance)) continue
      const origin = view.object.getWorldPosition(new Vector3())
      const n = data.normalAt(hit.x, hit.z)
      best = { point: new Vector3(hit.x, hit.y, hit.z).add(origin), normal: new Vector3(n[0], n[1], n[2]).normalize(), id, distance: hit.distance }
    }
    // Splats: their collision (renderer/src/splats/world).
    const splatHit = sync.splatWorlds?.raycast(ray, exclude, (id) => sync.isEffectivelyVisible(id))
    if (splatHit && (!best || splatHit.distance < best.distance)) best = splatHit
    this.raycaster.ray.copy(ray)
    this.raycaster.near = 0
    this.raycaster.far = best ? best.distance : Infinity
    const meshes = sync.visibleMeshes(this.meshes).filter((m) => {
      if (isTerrainPart(m) || m.userData.sprite) return false
      const id = m.userData.entityId as string | undefined
      return !!id && !exclude?.has(id)
    })
    const hits = this.raycaster.intersectObjects(meshes, false)
    hits.sort((a, b) => a.distance - b.distance)
    const hit = hits[0]
    if (hit && (!best || hit.distance < best.distance)) {
      const normal = hit.face ? hit.face.normal.clone().applyMatrix3(_n.getNormalMatrix(hit.object.matrixWorld)).normalize() : UP.clone()
      if (normal.dot(ray.direction) > 0) normal.negate()
      best = { point: hit.point.clone(), normal, id: (hit.object.userData.entityId as string) ?? null, distance: hit.distance }
    }
    return best
  }

  /** What the brush paints on: any surface, else the ground grid (a scene without a ground or terrain yet). */
  private brushSurface(ray: Ray, exclude?: ReadonlySet<string>): SurfaceHit | null {
    // The flat 2D view paints on the scene's plane (x right, y up).
    if (this.host.flat()) return { point: new Vector3(ray.origin.x, ray.origin.y, 0), normal: new Vector3(0, 0, 1), id: null, distance: 0 }
    const hit = this.surface(ray, exclude)
    if (hit || this.host.sync.terrains.size > 0) return hit
    const at = ray.intersectPlane(_ground, new Vector3())
    return at && at.distanceTo(ray.origin) < 1000 ? { point: at, normal: UP.clone(), id: null, distance: at.distanceTo(ray.origin) } : null
  }

  /** The surface straight below a point (from `top` down), or the ground grid when the scene has nothing there. */
  surfaceBelow(x: number, z: number, top: number, exclude?: ReadonlySet<string>): SurfaceHit | null {
    const ray = new Ray(new Vector3(x, top, z), new Vector3(0, -1, 0))
    const hit = this.surface(ray, exclude)
    // Buried under a terrain: its surface above counts too.
    const sync = this.host.sync
    let terrain: SurfaceHit | null = null
    for (const id of sync.terrains.ids()) {
      const view = sync.terrains.view(id)
      const data = view?.terrainData
      if (!view || !data || exclude?.has(id) || !sync.isEffectivelyVisible(id)) continue
      const origin = view.object.getWorldPosition(new Vector3())
      const lx = x - origin.x
      const lz = z - origin.z
      if (Math.abs(lx) > data.half || Math.abs(lz) > data.half) continue
      const y = data.heightAt(lx, lz) + origin.y
      const n = data.normalAt(lx, lz)
      if (!terrain || y > terrain.point.y) terrain = { point: new Vector3(x, y, z), normal: new Vector3(...n).normalize(), id, distance: top - y }
    }
    if (terrain && (!hit || terrain.point.y > hit.point.y)) return terrain
    if (hit) return hit
    if (sync.terrains.size === 0 && ray.intersectPlane(_ground, _v)) return { point: _v.clone(), normal: UP.clone(), id: null, distance: top }
    return null
  }

  /** Where something put down at a viewport point (default: the middle) goes: the surface there, else the ground grid. */
  placePoint(at?: { x: number; y: number }): { position: Vec3; normal: Vec3 } {
    const { width, height } = this.host.size()
    const x = at?.x ?? width / 2
    const y = at?.y ?? height / 2
    const ray = this.host.picker.ray(x, y)
    // The flat 2D view: the point on the XY plane under the cursor.
    if (this.host.flat()) return { position: [round(ray.origin.x), round(ray.origin.y), 0], normal: [0, 0, 1] }
    const hit = this.surface(ray)
    if (hit) return { position: round3(hit.point), normal: [hit.normal.x, hit.normal.y, hit.normal.z] }
    if (ray.intersectPlane(_ground, _v) && _v.distanceTo(ray.origin) < 500) return { position: round3(_v), normal: [0, 1, 0] }
    const p = this.host.controller.focalPointAt((x / width) * 2 - 1, -(y / height) * 2 + 1, new Vector3())
    return { position: round3(p), normal: [0, 1, 0] }
  }

  private async modelsSettled(ids: readonly string[], ms = 4000): Promise<void> {
    const started = performance.now()
    const doc = sceneStore.getState().doc
    if (!doc) return
    const all = ids.flatMap((id) => [id, ...descendantsOf(doc, id)])
    while (performance.now() - started < ms && all.some((id) => this.host.sync.views.get(id)?.model?.state === 'loading')) {
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  }

  /** World bounds of an entity and everything under it, from what the viewport shows. */
  boundsOf(id: string, out = new Box3()): Box3 | null {
    out.makeEmpty()
    this.host.sync.root.updateMatrixWorld(true)
    return this.host.sync.expandByEntity(id, out) && !out.isEmpty() ? out : null
  }

  /**
   * Stands objects on what is below them (their lowest point on the
   * surface), optionally leaning with its slope. `amend`: part of the step
   * that just added them (no step of its own).
   */
  async standOnSurface(ids: readonly string[], options: { amend?: boolean; lean?: boolean; label?: string } = {}): Promise<void> {
    await this.modelsSettled(ids)
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc || this.host.flat()) return
    const before = store.past.at(-1)?.id
    const lean = options.lean ?? placingStore.getState().lean
    let next = doc
    let moved = 0
    for (const id of topLevelOnly(doc, ids)) {
      const box = this.boundsOf(id)
      const entity = findEntity(next, id)
      if (!box || !entity) continue
      const exclude = new Set([id, ...descendantsOf(doc, id)])
      const cx = (box.min.x + box.max.x) / 2
      const cz = (box.min.z + box.max.z) / 2
      const hit = this.surfaceBelow(cx, cz, box.max.y + 0.05, exclude)
      if (!hit) continue
      const world = worldMatrix(next, id)
      const parentWorld = entity.parent ? worldMatrix(next, entity.parent) : null
      if (lean && Math.abs(hit.normal.y) < 0.9999) {
        _q.setFromUnitVectors(UP, hit.normal)
        const pivot = new Vector3(cx, box.min.y, cz)
        world.premultiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z)).premultiply(new Matrix4().makeRotationFromQuaternion(_q)).premultiply(new Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z))
      }
      const dy = hit.point.y - box.min.y
      if (Math.abs(dy) < 1e-4 && !lean) continue
      world.premultiply(_m.makeTranslation(0, dy, 0))
      const local = localFromWorld(world, parentWorld)
      next = updateEntity(next, id, { transform: lean ? { position: local.position, rotation: local.rotation } : { position: local.position } })
      moved++
    }
    if (!moved) return
    const state = sceneStore.getState()
    if (options.amend) {
      // Only when nothing else happened since the objects were added.
      if (state.doc === doc && state.past.at(-1)?.id === before && !state.gestureBase) sceneStore.setState({ doc: next })
      return
    }
    state.commit(options.label ?? (moved === 1 ? 'Drop to ground' : `Drop ${moved} objects to ground`), () => next)
  }

  // --- moving ---------------------------------------------------------------------------------

  /** A move with the gizmo starts: remembers where everything was and what it can snap to. */
  beginMove(entities: DragEntity[]): void {
    this.move = null
    const doc = sceneStore.getState().gestureBase ?? sceneStore.getState().doc
    if (!doc || this.host.flat() || !entities.length) return
    const moving = new Set<string>()
    for (const e of entities) for (const id of [e.id, ...descendantsOf(doc, e.id)]) moving.add(id)
    const boxes: Box[] = []
    const worlds: Matrix4[] = []
    for (const e of entities) {
      const box = this.boundsOf(e.id) ?? new Box3().setFromCenterAndSize(e.startWorldPosition, new Vector3(0.1, 0.1, 0.1))
      boxes.push(toBox(box))
      worlds.push(e.parentWorld.clone().multiply(localMatrix(e.start)))
    }
    const reachArea = boxes.reduce((b, x) => ({ min: b.min.map((v, i) => Math.min(v, x.min[i]!)) as Vec3, max: b.max.map((v, i) => Math.max(v, x.max[i]!)) as Vec3 }))
    const others: Box[] = []
    const owners: string[] = []
    for (const mesh of this.host.sync.visibleMeshes(this.meshes)) {
      const id = mesh.userData.entityId as string | undefined
      if (!id || moving.has(id) || isTerrainPart(mesh) || mesh.userData.sprite) continue
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      _box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      const b = toBox(_box)
      // Near enough to matter (within 40 m), at most 600 boxes.
      if (b.max.some((v, i) => v < reachArea.min[i]! - 40) || b.min.some((v, i) => v > reachArea.max[i]! + 40)) continue
      others.push(b)
      owners.push(id)
      if (others.length >= 600) break
    }
    this.move = { entities, moving, boxes, worlds, others, owners, base: doc }
    hintStore.getState().show(placingStore.getState().stickToSurfaces ? 'Shift: move freely  ·  Alt+drag: copy' : 'Shift: slide on surfaces  ·  Ctrl: no snapping  ·  Alt+drag: copy')
  }

  /**
   * Adjusts the gizmo's move: riding surfaces or snapping sides. Changes
   * `transforms` in place; returns a line for the pointer label.
   */
  adjustMove(transforms: Map<string, Partial<Transform>>, x: number, y: number, shift: boolean, ctrl: boolean): string | null {
    const s = this.move
    if (!s) return null
    const placing = placingStore.getState()
    const primary = s.entities[0]!
    const proposed = transforms.get(primary.id)?.position
    if (!proposed) return null
    const proposedWorld = new Vector3(...proposed).applyMatrix4(primary.parentWorld)
    const delta = proposedWorld.clone().sub(primary.startWorldPosition)
    const ride = placing.stickToSurfaces !== shift
    const setAll = (deltas: Vector3[], rotations?: (Quaternion | null)[]) => {
      s.entities.forEach((e, i) => {
        const world = s.worlds[i]!.clone()
        const rotation = rotations?.[i]
        if (rotation) {
          const box = s.boxes[i]!
          const pivot = new Vector3((box.min[0] + box.max[0]) / 2, box.min[1], (box.min[2] + box.max[2]) / 2)
          world.premultiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z)).premultiply(new Matrix4().makeRotationFromQuaternion(rotation)).premultiply(new Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z))
        }
        world.premultiply(_m.makeTranslation(deltas[i]!.x, deltas[i]!.y, deltas[i]!.z))
        const local = localFromWorld(world, e.parentWorld)
        transforms.set(e.id, rotation ? { position: local.position, rotation: local.rotation } : { position: local.position })
      })
    }
    if (ride) {
      const hit = this.surface(this.host.picker.ray(x, y), s.moving)
      if (!hit) return 'Nothing under the pointer to slide on'
      const box = s.boxes[0]!
      const d = new Vector3(hit.point.x - primary.startWorldPosition.x, hit.point.y - box.min[1], hit.point.z - primary.startWorldPosition.z)
      const deltas: Vector3[] = []
      const rotations: (Quaternion | null)[] = []
      s.entities.forEach((e, i) => {
        if (i === 0) {
          deltas.push(d.clone())
          rotations.push(placing.lean && hit.normal.y < 0.9999 ? new Quaternion().setFromUnitVectors(UP, hit.normal) : null)
          return
        }
        const b = s.boxes[i]!
        const cx = (b.min[0] + b.max[0]) / 2 + d.x
        const cz = (b.min[2] + b.max[2]) / 2 + d.z
        const under = this.surfaceBelow(cx, cz, b.max[1] + d.y + 2, s.moving)
        deltas.push(new Vector3(d.x, under ? under.point.y - b.min[1] : d.y, d.z))
        rotations.push(placing.lean && under && under.normal.y < 0.9999 ? new Quaternion().setFromUnitVectors(UP, under.normal) : null)
      })
      setAll(deltas, rotations)
      const name = hit.id ? findEntity(s.base, hit.id)?.name : null
      return name ? `On ${name}` : 'On the ground'
    }
    let snappedTo: string | null = null
    if (placing.snapSides && !ctrl && s.others.length) {
      const moved = s.boxes.reduce((b, x) => ({ min: b.min.map((v, i) => Math.min(v, x.min[i]!)) as Vec3, max: b.max.map((v, i) => Math.max(v, x.max[i]!)) as Vec3 }))
      const box: Box = { min: moved.min.map((v, i) => v + delta.getComponent(i)) as Vec3, max: moved.max.map((v, i) => v + delta.getComponent(i)) as Vec3 }
      const axes = ([0, 1, 2] as const).filter((i) => Math.abs(delta.getComponent(i)) > 1e-6)
      const center = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2)
      const reach = this.host.controller.worldPerPixelAt(center, this.host.size().height) * SNAP_PX
      const snap = snapBoxToBoxes(box, s.others, reach, axes)
      const target = snap.target.find((t) => t >= 0)
      if (target !== undefined) {
        delta.add(new Vector3(...snap.offset))
        snappedTo = this.copyName(s.base, s.owners[target]!)
      }
    }
    setAll(s.entities.map(() => delta))
    const axes = (['X', 'Y', 'Z'] as const).map((a, i) => [a, delta.getComponent(i)] as const).filter(([, v]) => Math.abs(v) > 5e-4)
    const moved = axes.length ? axes.map(([a, v]) => `${a} ${v < 0 ? '−' : ''}${formatMeters(Math.abs(v))}`).join('  ') : '0 m'
    return `${moved}${snappedTo ? `  ·  against ${snappedTo}` : ''}`
  }

  /** The name people know a mesh by: its copy's ("Wall piece"), else its own. */
  private copyName(doc: SceneDoc, id: string): string | null {
    for (let at = id.indexOf('/'); at > 0; at = id.indexOf('/', at + 1)) {
      const e = findEntity(doc, id.slice(0, at))
      if (e && copyOfEntity(e)) return e.name
    }
    return findEntity(doc, id)?.name ?? null
  }

  endMove(): void {
    this.move = null
    hintStore.getState().hide()
  }

  /** Alt+drag on the move arrows: copies the selection in the move's step, then moves the copies. */
  duplicateForDrag(): boolean {
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc || !store.selection.length) return false
    const result = duplicateEntities(doc, topLevelOnly(doc, store.selection))
    if (!result.newIds.length) return false
    store.beginGesture()
    store.updateGesture(() => result.doc)
    store.select(result.newIds)
    return true
  }

  // --- the place brush ----------------------------------------------------------------------------

  get brushActive(): boolean {
    return placingStore.getState().brush
  }

  /** Bounds of a source at size 1, standing on its origin (cached). */
  private async measure(source: string): Promise<Box | null> {
    if (this.measured.has(source)) return this.measured.get(source)!
    const file = isObjectPath(source) ? await materializeObject(source) : source
    if (!file) return null
    if (isObjectPath(file)) await ensureObjects([file])
    const entities = entitiesFor(file, { position: [0, 0, 0] })
    if (!entities) return null
    this.staging ??= new Staging({ url: (p) => projectFileUrl(p), models: this.host.sync.modelAssets })
    const doc: SceneDoc = { ...createEmptyScene('measure'), entities: entities.map((e, i) => (i === 0 ? { ...e, transform: { ...e.transform, rotation: [0, 0, 0] as Vec3 } } : e)) }
    this.staging.sync(doc)
    const started = performance.now()
    while (performance.now() - started < 4000 && [...this.staging.views.values()].some((v) => v.model?.state === 'loading')) await new Promise((r) => setTimeout(r, 40))
    this.staging.root.updateMatrixWorld(true)
    const box = new Box3()
    const ok = this.staging.expandByEntity(entities[0]!.id, box)
    const result = ok && !box.isEmpty() ? toBox(box) : null
    this.measured.set(source, result)
    return result
  }

  /** Prepares the brush's things (files copied in, sizes measured) so painting starts at once. */
  async prepareBrush(): Promise<void> {
    for (const source of placingStore.getState().sources) await this.measure(source)
  }

  private cursor(hit: SurfaceHit | null): void {
    const placing = placingStore.getState()
    this.ring.visible = !!hit && placing.brush
    if (hit) {
      this.ring.position.copy(hit.point).addScaledVector(hit.normal, 0.03)
      this.ring.quaternion.setFromUnitVectors(UP, hit.normal)
      this.ring.scale.setScalar(placing.radius)
      ;(this.ring.material as LineBasicMaterial).color.set(placing.erase || this.shiftDown ? 0xff7a6e : 0x8fd16a)
    }
    this.host.requestRender()
  }

  private shiftDown = false

  brushHover(ray: Ray, shift: boolean): void {
    if (!this.brushActive) {
      if (this.ring.visible) this.cursor(null)
      return
    }
    this.shiftDown = shift
    this.cursor(this.brushSurface(ray, this.brushGroupSet()))
  }

  hideBrushCursor(): void {
    if (this.ring.visible) this.cursor(null)
  }

  /** The brushed set painted with exactly these sources, if there is one. */
  private brushGroupId(doc: SceneDoc, sources: readonly string[]): string | null {
    const key = sourcesKey(sources)
    return doc.entities.find((e) => {
      if (!isPaintedSet(e)) return false
      const painted = (e.components as Record<string, unknown>).paintedSources
      return Array.isArray(painted) && sourcesKey(painted as string[]) === key
    })?.id ?? null
  }

  /** Every brushed set and what is in it (the brush paints on the ground under them, not on them). */
  private brushGroupSet(): Set<string> {
    const doc = sceneStore.getState().doc
    const out = new Set<string>()
    if (!doc) return out
    for (const e of doc.entities) if (isPaintedSet(e)) for (const id of [e.id, ...descendantsOf(doc, e.id)]) out.add(id)
    return out
  }

  brushDown(ray: Ray, e: PointerEvent): boolean {
    if (!this.brushActive || e.button !== 0 || e.altKey) return false
    const placing = placingStore.getState()
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) return false
    if (!placing.sources.length && !(placing.erase || e.shiftKey)) {
      toast.info('Choose what the brush places', { description: 'Pick reusable objects, models or Shapes on the brush rail.' })
      return true
    }
    const exclude = this.brushGroupSet()
    const hit = this.brushSurface(ray, exclude)
    if (!hit) return true
    const groupId = this.brushGroupId(doc, placing.sources)
    // Spacing holds against everything painted, whichever set it is in.
    const sets = new Set(doc.entities.filter(isPaintedSet).map((x) => x.id))
    const existing: [number, number][] = []
    const depth = this.host.flat() ? 1 : 2
    for (const child of doc.entities) if (child.parent && sets.has(child.parent)) existing.push([child.transform.position[0], child.transform.position[depth]])
    store.beginGesture()
    this.stroke = { erase: placing.erase || e.shiftKey, rng: random((Date.now() ^ (Math.random() * 1e9)) >>> 0), existing, placed: 0, removed: 0, last: hit.point.clone(), groupId, exclude }
    this.dab(hit)
    return true
  }

  brushMove(ray: Ray): void {
    const stroke = this.stroke
    if (!stroke) return
    const hit = this.brushSurface(ray, stroke.exclude)
    this.cursor(hit)
    if (!hit) return
    const placing = placingStore.getState()
    if (hit.point.distanceTo(stroke.last) < Math.max(placing.spacing * 0.6, placing.radius * 0.3)) return
    stroke.last.copy(hit.point)
    this.dab(hit)
  }

  brushUp(cancel = false): void {
    const stroke = this.stroke
    if (!stroke) return
    this.stroke = null
    const store = sceneStore.getState()
    if (!store.gestureBase) return
    if (cancel || (!stroke.placed && !stroke.removed)) {
      if (cancel) store.cancelGesture()
      else store.endGesture('Paint')
      return
    }
    const names = placingStore.getState().sources.map(sourceLabel)
    const what = names.length === 1 ? names[0]! : 'objects'
    store.endGesture(stroke.erase ? `Erase ${stroke.removed} painted ${stroke.removed === 1 ? 'object' : 'objects'}` : `Paint ${what} (${stroke.placed})`)
  }

  private dab(hit: SurfaceHit): void {
    const stroke = this.stroke
    const store = sceneStore.getState()
    if (!stroke || !store.gestureBase) return
    const placing = placingStore.getState()
    if (stroke.erase) {
      // Erasing takes painted things out of any brushed set; a set left empty goes too.
      const doc = store.doc!
      const sets = new Set(doc.entities.filter(isPaintedSet).map((e) => e.id))
      if (!sets.size) return
      const r2 = placing.radius * placing.radius
      const flat = this.host.flat()
      const doomed = doc.entities.filter((e) => e.parent && sets.has(e.parent) && (e.transform.position[0] - hit.point.x) ** 2 + (flat ? e.transform.position[1] - hit.point.y : e.transform.position[2] - hit.point.z) ** 2 <= r2).map((e) => e.id)
      if (!doomed.length) return
      stroke.removed += doomed.length
      const gone = new Set(doomed)
      const emptied = [...sets].filter((set) => !doc.entities.some((e) => e.parent === set && !gone.has(e.id)))
      store.updateGesture((d) => removeEntities(d, [...doomed, ...emptied]))
      stroke.existing = stroke.existing.filter(([x, z]) => (x - hit.point.x) ** 2 + (z - (flat ? hit.point.y : hit.point.z)) ** 2 > r2)
      return
    }
    const area = Math.PI * placing.radius * placing.radius
    const count = Math.max(1, Math.min(10, Math.round(area / (placing.spacing * placing.spacing * 3))))
    const flat = this.host.flat()
    const points = scatterPoints([hit.point.x, flat ? hit.point.y : hit.point.z], placing.radius, placing.spacing, count, stroke.existing, stroke.rng)
    if (!points.length) return
    const groups: Entity[][] = []
    if (!stroke.groupId) {
      stroke.groupId = generateEntityId()
      const group: Entity = { id: stroke.groupId, name: setName(placing.sources), parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { paintedGroup: true, paintedSources: [...new Set(placing.sources)] } as Entity['components'] }
      store.updateGesture((d) => addEntity(d, group))
      stroke.exclude.add(stroke.groupId)
    }
    for (const [x, z] of points) {
      const source = placing.sources[Math.floor(stroke.rng() * placing.sources.length)]!
      const file = isObjectPath(source) ? this.materialized.get(source) : source
      if (!file) {
        void this.measure(source).then(() => this.rememberFile(source))
        continue
      }
      const size = randomSize(placing.sizeMin, placing.sizeMax, stroke.rng)
      if (flat) {
        // 2D: things stand at their feet on the plane, upright (no turning).
        const made2d = entitiesFor(file, { position: [round(x), round(z), 0], scale: [size, size, 1] }, stroke.groupId)
        if (!made2d) continue
        groups.push(made2d)
        stroke.existing.push([x, z])
        continue
      }
      const under = this.surfaceBelow(x, z, hit.point.y + placing.radius + 4, stroke.exclude)
      if (!under) continue
      const box = this.measured.get(source) ?? null
      const bottom = box ? box.min[1] * size : 0
      const turn = randomTurn(placing.turn, stroke.rng)
      let rotation: Vec3 = [0, turn, 0]
      if (placing.lean && under.normal.y < 0.9999) {
        const q = new Quaternion().setFromUnitVectors(UP, under.normal).multiply(new Quaternion().setFromAxisAngle(UP, (turn * Math.PI) / 180))
        rotation = localFromWorld(new Matrix4().makeRotationFromQuaternion(q), null).rotation
      }
      const made = entitiesFor(file, { position: [round(x), round(under.point.y - bottom), round(z)], rotation, scale: [size, size, size] }, stroke.groupId)
      if (!made) continue
      groups.push(made)
      stroke.existing.push([x, z])
    }
    if (!groups.length) return
    stroke.placed += groups.length
    store.updateGesture((d) => {
      let next = d
      for (const [root, ...parts] of groups) {
        const added = addEntity(next, root!)
        next = { ...added, entities: [...added.entities, ...parts] }
      }
      return next
    })
  }

  private readonly materialized = new Map<string, string>()

  private async rememberFile(source: string): Promise<void> {
    const file = await materializeObject(source)
    if (file) this.materialized.set(source, file)
  }

  /** Copies kit objects in and measures everything the brush will place. */
  async readyBrush(): Promise<void> {
    for (const source of placingStore.getState().sources) {
      if (isObjectPath(source)) await this.rememberFile(source)
      await this.measure(source)
    }
  }

  // --- placing many (the AI's place_objects) ---------------------------------------------------

  /**
   * Places things at world [x, z] spots, each standing on the surface there
   * (the highest one), in one step. Sources mix at random. Returns what was placed.
   */
  async placeAt(sources: readonly string[], spots: readonly [number, number][], options: { turn?: number; size?: [number, number]; lean?: boolean; parent?: string | null; seed?: number; label?: string } = {}): Promise<{ id: string; name: string; position: Vec3; on: string }[]> {
    const files: string[] = []
    for (const source of sources) {
      const file = isObjectPath(source) ? await materializeObject(source) : source
      if (!file) throw new Error(`"${source}" is not a reusable object, model or Shape this project has.`)
      if (isObjectPath(file)) await ensureObjects([file])
      if (!entitiesFor(file, { position: [0, 0, 0] })) throw new Error(`"${source}" cannot be placed (use a .object.json, a .glb/.gltf or a Shape: box, sphere, cylinder, cone, capsule, torus).`)
      await this.measure(file)
      this.measured.set(source, this.measured.get(file) ?? null)
      files.push(file)
    }
    const rng = random(options.seed ?? ((Date.now() ^ (Math.random() * 1e9)) >>> 0))
    const groups: Entity[][] = []
    const report: { id: string; name: string; position: Vec3; on: string }[] = []
    const doc = sceneStore.getState().doc
    if (!doc) throw new Error('No scene is open in the editor.')
    const parentWorld = options.parent ? worldMatrix(doc, options.parent) : null
    for (const [x, z] of spots) {
      const file = files[Math.floor(rng() * files.length)]!
      const under = this.surfaceBelow(x, z, 5000)
      const y = under ? under.point.y : 0
      const size = options.size ? randomSize(options.size[0], options.size[1], rng) : 1
      const box = this.measured.get(file) ?? null
      const turn = options.turn ? randomTurn(options.turn, rng) : 0
      let world = new Matrix4().makeRotationY((turn * Math.PI) / 180)
      if (options.lean && under && under.normal.y < 0.9999) world = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(UP, under.normal)).multiply(world)
      const template = entitiesFor(file, { position: [0, 0, 0] })![0]!
      world.scale(new Vector3(...template.transform.scale).multiplyScalar(size))
      world.setPosition(x, y - (box ? box.min[1] * size : 0), z)
      const local = localFromWorld(world, parentWorld)
      const made = entitiesFor(file, local, options.parent ?? null)
      if (!made) continue
      groups.push(made)
      report.push({ id: made[0]!.id, name: made[0]!.name, position: local.position, on: under?.id ? (findEntity(doc, under.id)?.name ?? 'ground') : 'ground' })
    }
    if (!groups.length) return []
    const names = [...new Set(report.map((r) => r.name))]
    sceneStore.getState().commit(options.label ?? (groups.length === 1 ? `Add ${names[0]}` : `Place ${groups.length} ${names.length === 1 ? names[0] : 'objects'}`), (d) => {
      let next = d
      for (const [root, ...parts] of groups) {
        const added = addEntity(next, root!)
        next = { ...added, entities: [...added.entities, ...parts] }
      }
      return next
    })
    return report
  }

  /** How far apart things of a source sit by default (their footprint). */
  footprint(source: string): number {
    const box = this.measured.get(source)
    return box ? Math.max(0.5, Math.max(box.max[0] - box.min[0], box.max[2] - box.min[2]) * 1.2) : 2
  }

  // --- drops from Assets ---------------------------------------------------------------------------

  /** A reusable object dragged over the view: shown where it would stand. */
  dragOver(path: string, x: number, y: number): void {
    if (this.host.flat()) return
    if (!this.preview || this.preview.path !== path) {
      this.clearPreview()
      const sync = new Staging({ url: (p) => projectFileUrl(p), models: this.host.sync.modelAssets, onModelChange: () => this.host.requestRender(), onMaterialChange: () => this.host.requestRender() })
      this.preview = { sync, path, ready: false }
      this.host.previewGroup.add(sync.root)
      void (async () => {
        const file = await materializeObject(path)
        if (!file || this.preview?.sync !== sync) return
        await ensureObjects([file])
        const entities = entitiesFor(file, { position: [0, 0, 0] })
        if (!entities || this.preview?.sync !== sync) return
        sync.sync({ ...createEmptyScene('preview'), entities })
        this.preview.ready = true
        this.positionPreview(x, y)
      })()
    }
    this.positionPreview(x, y)
  }

  private lastDrag = { x: 0, y: 0 }

  private positionPreview(x: number, y: number): void {
    this.lastDrag = { x, y }
    const preview = this.preview
    if (!preview?.ready) return
    const point = this.placePoint({ x, y })
    preview.sync.root.position.set(...point.position)
    preview.sync.root.updateMatrixWorld(true)
    const box = new Box3()
    const first = [...preview.sync.views.keys()][0]
    if (first && preview.sync.expandByEntity(first, box) && !box.isEmpty()) {
      preview.sync.root.position.y += point.position[1] - box.min.y
      preview.sync.root.updateMatrixWorld(true)
    }
    this.host.requestRender()
  }

  clearPreview(): void {
    if (!this.preview) return
    this.preview.sync.root.removeFromParent()
    this.preview.sync.dispose()
    this.preview = null
    this.host.requestRender()
  }

  // --- arranging ------------------------------------------------------------------------------------

  private selectionBoxes(): { ids: string[]; boxes: Box[] } | null {
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) return null
    const ids = topLevelOnly(doc, store.selection)
    const boxes: Box[] = []
    const kept: string[] = []
    for (const id of ids) {
      const box = this.boundsOf(id)
      if (!box) continue
      boxes.push(toBox(box))
      kept.push(id)
    }
    return { ids: kept, boxes }
  }

  /** Moves objects by world offsets in one step. */
  private shiftWorld(label: string, ids: readonly string[], offsets: readonly Vec3[]): void {
    const store = sceneStore.getState()
    store.commit(label, (doc) => {
      let next = doc
      ids.forEach((id, i) => {
        const o = offsets[i]!
        if (!o.some((v) => Math.abs(v) > 1e-6)) return
        const entity = findEntity(next, id)
        if (!entity) return
        const world = worldMatrix(next, id).premultiply(_m.makeTranslation(o[0], o[1], o[2]))
        const local = localFromWorld(world, entity.parent ? worldMatrix(next, entity.parent) : null)
        next = updateEntity(next, id, { transform: { position: local.position } })
      })
      return next
    })
  }

  align(axis: 0 | 1 | 2, edge: AlignEdge): void {
    const sel = this.selectionBoxes()
    if (!sel || sel.ids.length < 2) return void toast.info('Select two or more objects to line them up')
    const offsets = alignOffsets(sel.boxes, axis, edge, 'first').map((d) => [axis === 0 ? d : 0, axis === 1 ? d : 0, axis === 2 ? d : 0] as Vec3)
    this.shiftWorld(`Align ${sel.ids.length} objects`, sel.ids, offsets)
  }

  distribute(axis: 0 | 1 | 2): void {
    const sel = this.selectionBoxes()
    if (!sel || sel.ids.length < 3) return void toast.info('Select three or more objects to space them evenly')
    const offsets = distributeOffsets(sel.boxes, axis).map((d) => [axis === 0 ? d : 0, axis === 1 ? d : 0, axis === 2 ? d : 0] as Vec3)
    this.shiftWorld(`Space ${sel.ids.length} objects evenly`, sel.ids, offsets)
  }

  /** Random turn (and size) for natural variety: one step, standing on the ground again. */
  async randomize(kind: 'turn' | 'size' | 'both'): Promise<void> {
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) return
    const ids = topLevelOnly(doc, store.selection)
    if (!ids.length) return
    const placing = placingStore.getState()
    const rng = random((Date.now() ^ (Math.random() * 1e9)) >>> 0)
    store.commit(kind === 'size' ? 'Random size' : kind === 'turn' ? 'Random turn' : 'Random turn and size', (d) => {
      let next = d
      for (const id of ids) {
        const e = findEntity(next, id)!
        const rotation: Vec3 = kind === 'size' ? e.transform.rotation : [e.transform.rotation[0], round(e.transform.rotation[1] + randomTurn(placing.turn, rng)), e.transform.rotation[2]]
        const f = kind === 'turn' ? 1 : randomSize(placing.sizeMin, placing.sizeMax, rng)
        next = updateEntity(next, id, { transform: { rotation, scale: e.transform.scale.map((v) => round(v * f)) as Vec3 } })
      }
      return next
    })
    if (kind !== 'turn') await this.standOnSurface(ids, { amend: true })
  }

  /** Live repeat of the selection (line, grid, circle). Call `endRepeat` to keep or drop it. */
  repeat(options: RepeatOptions): number {
    const store = sceneStore.getState()
    if (!store.doc) return 0
    if (!store.gestureBase) {
      store.beginGesture()
      this.repeatBase = { selection: topLevelOnly(store.doc, store.selection), doc: store.doc }
    }
    const base = this.repeatBase
    if (!base?.selection.length) return 0
    const offsets = repeatOffsets(options)
    const pivot = this.boundsOf(base.selection[0]!)
    const center = pivot ? pivot.getCenter(new Vector3()) : new Vector3()
    store.updateGesture(() => {
      let next = base.doc
      for (const { offset, turn } of offsets) {
        const result = duplicateEntities(next, base.selection)
        next = result.doc
        result.newIds.forEach((id) => {
          const entity = findEntity(next, id)!
          const world = worldMatrix(next, id)
          if (turn) world.premultiply(new Matrix4().makeTranslation(-center.x, -center.y, -center.z)).premultiply(new Matrix4().makeRotationY((turn * Math.PI) / 180)).premultiply(new Matrix4().makeTranslation(center.x, center.y, center.z))
          world.premultiply(_m.makeTranslation(offset[0], offset[1], offset[2]))
          const local = localFromWorld(world, entity.parent ? worldMatrix(next, entity.parent) : null)
          next = updateEntity(next, id, { transform: turn ? { position: local.position, rotation: local.rotation } : { position: local.position } })
        })
      }
      return next
    })
    return offsets.length * base.selection.length
  }

  private repeatBase: { selection: string[]; doc: SceneDoc } | null = null

  /** The selection's size along a heading (degrees around the vertical), for spacing repeats edge to edge. */
  selectionSize(heading = 0): number {
    const sel = this.selectionBoxes()
    if (!sel?.boxes.length) return 1
    const b = sel.boxes[0]!
    const a = (heading * Math.PI) / 180
    return Math.abs(Math.cos(a)) * (b.max[0] - b.min[0]) + Math.abs(Math.sin(a)) * (b.max[2] - b.min[2])
  }

  endRepeat(keep: boolean, label: string): void {
    const store = sceneStore.getState()
    this.repeatBase = null
    if (!store.gestureBase) return
    if (keep) store.endGesture(label)
    else store.cancelGesture()
  }

  /** Copies of reusable objects in the open scene (for "Select all copies" and the agent). */
  copyRoots(doc: SceneDoc): string[] {
    return doc.entities.filter((e) => copyOfEntity(e)).map((e) => e.id)
  }
}

const round = (v: number) => Math.round(v * 1e4) / 1e4
const round3 = (v: Vector3): Vec3 => [round(v.x), round(v.y), round(v.z)]

function formatMeters(m: number): string {
  return m < 10 ? `${m.toFixed(2)} m` : `${m.toFixed(1)} m`
}
