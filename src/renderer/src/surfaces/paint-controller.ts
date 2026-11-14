/**
 * The viewport's paint brush for objects: a ring on the object's surface
 * under the pointer, and strokes that paint into the object's mask (the
 * channel of the layer being painted) by distance on the object, so they
 * run across edges and UV seams. Shapes map their mask as a box; models by
 * their own UVs when those are clean (no overlapping islands), otherwise the
 * brush says why it cannot paint.
 *
 * Each stroke is one step of the scene's undo: the mask's stroke count
 * (`surface.paint.rev`) goes up in the scene, the pixels it changed are
 * remembered, and when undo or redo changes the count the mask is stepped
 * back or forward to match, then saved.
 */
import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Raycaster,
  RingGeometry,
  Vector3,
  type BufferGeometry,
  type Group,
  type Object3D,
  type Ray,
} from 'three'
import { buildPositionMap, copyRect, MAX_PAINT_OVERLAP, paintDab, stepMask, unionRect, type MaskPatch, type PaintMapping, type PositionMap, type Rect } from '@shared/surface/paint'
import { PAINT_SIZE, type SurfaceComponent } from '@shared/surface/component'
import { encodePng } from '@shared/pixel/png'
import { bytesToBase64 } from '@shared/pixel/base64'
import { findEntity, updateEntity } from '@shared/scene-ops'
import type { SceneDoc } from '@shared/scene'
import type { SceneSync } from '@/viewport/engine/sceneSync'
import { bridge } from '@/lib/bridge'
import { sceneStore } from '@/store/scene'
import { toast } from '@/components/ui'
import { paintStore } from './paint-mode'

interface Target {
  mesh: Mesh
  map: PositionMap
}

const maps = new WeakMap<BufferGeometry, Map<PaintMapping, PositionMap>>()

function positionMap(geometry: BufferGeometry, mapping: PaintMapping): PositionMap {
  let byMode = maps.get(geometry)
  if (!byMode) maps.set(geometry, (byMode = new Map()))
  let map = byMode.get(mapping)
  if (!map) {
    const position = geometry.getAttribute('position')
    const flat = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) {
      flat[i * 3] = position.getX(i)
      flat[i * 3 + 1] = position.getY(i)
      flat[i * 3 + 2] = position.getZ(i)
    }
    const uvAttr = geometry.getAttribute('uv')
    let uvs: Float32Array | null = null
    if (uvAttr) {
      uvs = new Float32Array(uvAttr.count * 2)
      for (let i = 0; i < uvAttr.count; i++) {
        uvs[i * 2] = uvAttr.getX(i)
        uvs[i * 2 + 1] = uvAttr.getY(i)
      }
    }
    const index = geometry.getIndex()
    map = buildPositionMap(PAINT_SIZE, flat, index ? (index.array as ArrayLike<number>) : null, mapping, uvs)
    byMode.set(mapping, map)
  }
  return map
}

const _ray = new Raycaster()
const _local = new Vector3()
const _scale = new Vector3()
const _n = new Vector3()
const _pos = new Vector3()
const _q = new Quaternion()

/** Remembered strokes per mask file: patches by stroke count, and the count the mask shows. */
const history = new Map<string, { patches: Map<number, MaskPatch>; rev: number }>()

export class SurfacePaintController {
  private readonly cursor: Mesh
  private stroke: { file: string; before: Uint8Array; rect: Rect | null; last: Vector3 | null; targets: Target[]; channel: number; mask: Uint8Array; shiftErase?: boolean } | null = null
  private readonly unsubscribe: () => void
  private warned = ''

  constructor(private readonly host: { sync: SceneSync; previewGroup: Group; requestRender(): void }) {
    this.cursor = new Mesh(new RingGeometry(0.92, 1, 48), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthTest: false, side: DoubleSide }))
    this.cursor.renderOrder = 20
    this.cursor.visible = false
    this.cursor.name = 'Paint brush'
    host.previewGroup.add(this.cursor)
    this.unsubscribe = sceneStore.subscribe((state, prev) => {
      if (state.doc !== prev.doc && state.doc) this.followUndo(state.doc)
    })
  }

  get active(): boolean {
    return !!paintStore.getState().target
  }

  /** The object's meshes the brush paints and how its mask maps onto them. */
  private targets(): { file: string; channel: number; targets: Target[] } | null {
    const target = paintStore.getState().target
    const doc = sceneStore.getState().doc
    if (!target || !doc) return null
    const entity = findEntity(doc, target.entityId)
    const file = (entity?.components.surface as SurfaceComponent | undefined)?.paint?.file
    const view = this.host.sync.views.get(target.entityId)
    if (!entity || !file || !view) return null
    const out: Target[] = []
    if (view.mesh) out.push({ mesh: view.mesh, map: positionMap(view.mesh.geometry, 'box') })
    else if (view.model?.instance) {
      view.model.instance.traverse((o: Object3D) => {
        const m = o as Mesh
        if (!m.isMesh || !m.geometry.getAttribute('uv')) return
        const map = positionMap(m.geometry, 'uv')
        if (map.overlap > MAX_PAINT_OVERLAP) {
          if (this.warned !== file) {
            this.warned = file
            toast.warning('This model’s texture layout overlaps', { description: 'Parts of it share the same place in its UVs, so paint would show in several spots. Paint works on Shapes and on models with clean UVs.' })
          }
          return
        }
        out.push({ mesh: m, map })
      })
    }
    return out.length ? { file, channel: target.channel, targets: out } : null
  }

  private hit(ray: Ray, targets: Target[]) {
    _ray.ray.copy(ray)
    _ray.near = 0
    _ray.far = Infinity
    const hits = _ray.intersectObjects(targets.map((t) => t.mesh), false)
    return hits[0] ?? null
  }

  hover(ray: Ray): void {
    const t = this.active ? this.targets() : null
    const hit = t ? this.hit(ray, t.targets) : null
    if (!hit) {
      if (this.cursor.visible) {
        this.cursor.visible = false
        this.host.requestRender()
      }
      return
    }
    const { radius, erase } = paintStore.getState()
    this.cursor.visible = true
    this.cursor.position.copy(hit.point)
    if (hit.face) _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld)
    else _n.set(0, 1, 0)
    this.cursor.position.addScaledVector(_n, 0.01)
    this.cursor.lookAt(_local.copy(hit.point).add(_n))
    this.cursor.scale.setScalar(radius)
    ;(this.cursor.material as MeshBasicMaterial).color.set(erase ? '#ff9b8a' : '#ffffff')
    this.host.requestRender()
  }

  hideCursor(): void {
    if (!this.cursor.visible) return
    this.cursor.visible = false
    this.host.requestRender()
  }

  /** Starts a stroke where the pointer is over the object. */
  begin(ray: Ray, e: PointerEvent): boolean {
    if (!this.active || e.button !== 0) return false
    const t = this.targets()
    if (!t) return false
    const hit = this.hit(ray, t.targets)
    if (!hit) return false
    const texture = this.host.sync.surfaces.paintTexture(t.file)
    const mask = texture.image.data as Uint8Array
    this.host.sync.surfaces.livePaint.add(t.file)
    // Shift held erases for this stroke, like the other brushes (viewport/brush-kit).
    this.stroke = { file: t.file, before: mask.slice(), rect: null, last: null, targets: t.targets, channel: t.channel, mask, shiftErase: e.shiftKey }
    if (e.altKey) paintStore.getState().set({ erase: true })
    this.dabAt(hit.point)
    return true
  }

  move(ray: Ray): void {
    this.hover(ray)
    const s = this.stroke
    if (!s) return
    const hit = this.hit(ray, s.targets)
    if (hit) this.dabAt(hit.point)
  }

  private dabAt(point: Vector3): void {
    const s = this.stroke
    if (!s) return
    const brush = paintStore.getState()
    const step = Math.max(0.01, brush.radius * 0.3)
    const points: Vector3[] = []
    if (s.last) {
      const d = s.last.distanceTo(point)
      const n = Math.min(64, Math.floor(d / step))
      for (let i = 1; i <= n; i++) points.push(s.last.clone().lerp(point, i / (n + 1)))
    }
    points.push(point.clone())
    for (const p of points) {
      for (const t of s.targets) {
        t.mesh.updateWorldMatrix(true, false)
        _local.copy(p)
        t.mesh.worldToLocal(_local)
        t.mesh.matrixWorld.decompose(_pos, _q, _scale)
        const rect = paintDab(s.mask, t.map, s.channel, { center: [_local.x, _local.y, _local.z], radius: brush.radius, strength: brush.strength * 0.35, softness: brush.softness, erase: brush.erase || !!s.shiftErase }, [_scale.x, _scale.y, _scale.z])
        s.rect = unionRect(s.rect, rect)
      }
    }
    s.last = point.clone()
    const texture = this.host.sync.surfaces.paintTexture(s.file)
    texture.needsUpdate = true
    this.host.requestRender()
  }

  /** Ends the stroke: one undo step, and the mask is saved. */
  end(): void {
    const s = this.stroke
    this.stroke = null
    if (!s || !s.rect) return
    const store = sceneStore.getState()
    const doc = store.doc
    const target = paintStore.getState().target
    const entity = doc && target ? findEntity(doc, target.entityId) : undefined
    const surface = entity?.components.surface as SurfaceComponent | undefined
    if (!entity || !surface?.paint) return
    const rev = surface.paint.rev
    let h = history.get(s.file)
    if (!h) history.set(s.file, (h = { patches: new Map(), rev }))
    h.patches.set(rev, { rect: s.rect, before: copyRect(s.before, PAINT_SIZE, s.rect), after: copyRect(s.mask, PAINT_SIZE, s.rect) })
    // Strokes after an undo replace the ones that were undone.
    for (const key of [...h.patches.keys()]) if (key > rev) h.patches.delete(key)
    h.rev = rev + 1
    store.commit(paintStore.getState().erase ? `Erase paint on ${entity.name}` : `Paint on ${entity.name}`, (d) => updateEntity(d, entity.id, { components: { surface: { ...surface, paint: { ...surface.paint!, rev: rev + 1 } } } }))
    void this.save(s.file, s.mask)
  }

  private async save(file: string, mask: Uint8Array): Promise<void> {
    const png = encodePng({ width: PAINT_SIZE, height: PAINT_SIZE, data: mask })
    const result = await bridge.invoke('project:writeBytes', file, bytesToBase64(png))
    if (!result.ok) toast.error('The paint could not be saved', { description: result.error })
  }

  /** Undo or redo changed a stroke count: step the mask to match. */
  private followUndo(doc: SceneDoc): void {
    for (const entity of doc.entities) {
      const paint = (entity.components.surface as SurfaceComponent | undefined)?.paint
      if (!paint) continue
      const h = history.get(paint.file)
      if (!h || h.rev === paint.rev) continue
      const texture = this.host.sync.surfaces.paintTexture(paint.file)
      const mask = texture.image.data as Uint8Array
      if (stepMask(mask, PAINT_SIZE, h.patches, h.rev, paint.rev)) {
        h.rev = paint.rev
        texture.needsUpdate = true
        this.host.requestRender()
        void this.save(paint.file, mask)
      }
    }
  }

  dispose(): void {
    this.unsubscribe()
    this.cursor.removeFromParent()
    this.cursor.geometry.dispose()
    ;(this.cursor.material as MeshBasicMaterial).dispose()
  }
}
