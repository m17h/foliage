/**
 * Joints in the view (shared/joint): a selected object's joint shows where
 * it holds (a handle on the object), where it holds on to (a ring handle on
 * the other object or in the world, when that is somewhere else: ropes,
 * springs, a point set by hand), a line between them, a hinge's or
 * slider's axis, and how far a hinge turns (its limit arc) or a slider
 * slides. Dragging a handle moves that point with the view's snapping (on
 * the plane in 2D; along the ground at its height in 3D, Shift: up and
 * down); each drag is one undo step.
 *
 * Like the other helpers, all of it lives in its own group in world space;
 * the handles keep a constant size on screen.
 */
import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  Matrix4,
  Plane,
  Ray,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Camera,
  type Texture,
} from 'three'
import type { SceneDoc } from '@shared/scene'
import { jointOf, type JointComponent, type JointPoint } from '@shared/joint/format'
import { jointPlace, limitArc, toLocal, type JointPlace } from '@/joints/geometry'
import type { CameraController } from './cameraController'
import type { SceneSync } from './sceneSync'
import { LAYER_HELPERS, RENDER_ORDER_HELPERS, THEME } from './constants'
import { dragPlane, dragTarget } from './path-handles'

export type JointHandleKind = 'anchor' | 'other'

/** Pixel radius a handle answers within. */
const PICK_PX = 10
/** Handle size on screen (CSS pixels). */
const HANDLE_PX = 14
/** How long the axis line and the limit arc are (meters). */
const AXIS_LENGTH = 0.6

interface JointEntry {
  id: string
  key: string
  place: JointPlace
  ownerMatrix: Matrix4
  targetMatrix: Matrix4 | null
  lines: Line[]
  handles: Sprite[]
  kinds: JointHandleKind[]
  world: Vector3[]
}

export interface JointHit {
  id: string
  kind: JointHandleKind
  world: Vector3
  handle: number
}

function handleTexture(kind: JointHandleKind): Texture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  ctx.beginPath()
  ctx.arc(c, c, size * 0.36, 0, Math.PI * 2)
  if (kind === 'anchor') {
    ctx.fillStyle = THEME.warning
    ctx.fill()
    ctx.lineWidth = size * 0.1
    ctx.strokeStyle = THEME.app
    ctx.stroke()
  } else {
    ctx.fillStyle = 'rgba(19,21,25,0.6)'
    ctx.fill()
    ctx.lineWidth = size * 0.12
    ctx.strokeStyle = THEME.warning
    ctx.stroke()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

const _v = new Vector3()

export class JointLayer {
  readonly group = new Group()
  private readonly entries = new Map<string, JointEntry>()
  private textures: Record<JointHandleKind, Texture> | null = null
  private captureMode = false
  private hovered: { id: string; handle: number } | null = null

  constructor() {
    this.group.name = 'EditorJoints'
  }

  private texture(kind: JointHandleKind): Texture {
    this.textures ??= { anchor: handleTexture('anchor'), other: handleTexture('other') }
    return this.textures[kind]
  }

  /** Rebuilds the selected objects' joints to match the scene (after each sync or selection change). */
  sync(scene: SceneSync, doc: SceneDoc | null, selected: readonly string[], locked: (id: string) => boolean): void {
    const alive = new Set<string>()
    const mode = doc?.mode === '2d' ? '2d' : '3d'
    const ids = new Set(doc?.entities.map((e) => e.id) ?? [])
    const matrixOf = (id: string): Matrix4 | null => {
      const view = scene.views.get(id)
      if (!view) return null
      view.group.updateWorldMatrix(true, false)
      return view.group.matrixWorld
    }
    for (const id of selected) {
      const entity = doc?.entities.find((e) => e.id === id)
      const joint = entity ? jointOf(entity.components as Record<string, unknown>) : null
      if (!entity || !joint || locked(id) || !scene.isEffectivelyVisible(id)) continue
      const place = jointPlace(id, joint, mode, matrixOf, (other) => ids.has(other))
      if (!place) continue
      alive.add(id)
      const ownerMatrix = matrixOf(id)!.clone()
      const targetMatrix = place.target ? (matrixOf(place.target)?.clone() ?? null) : null
      const key = JSON.stringify([joint, ownerMatrix.elements, targetMatrix?.elements ?? null])
      let entry = this.entries.get(id)
      if (entry && entry.key === key) continue
      if (entry) this.clear(entry)
      entry = { id, key, place, ownerMatrix, targetMatrix, lines: [], handles: [], kinds: [], world: [] }
      this.entries.set(id, entry)
      this.draw(entry)
    }
    for (const [id, entry] of this.entries) {
      if (alive.has(id)) continue
      this.clear(entry)
      this.entries.delete(id)
    }
    this.applyStyles()
  }

  private line(entry: JointEntry, points: readonly Vector3[], color: string, opacity: number, dashed = false): void {
    if (points.length < 2) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap((p) => [p.x, p.y, p.z]), 3))
    const material = dashed
      ? new LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.08, gapSize: 0.06, depthTest: false, depthWrite: false, toneMapped: false })
      : new LineBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false })
    const object = new Line(geometry, material)
    if (dashed) object.computeLineDistances()
    object.layers.set(LAYER_HELPERS)
    object.renderOrder = RENDER_ORDER_HELPERS + 9
    object.frustumCulled = false
    entry.lines.push(object)
    this.group.add(object)
  }

  private handle(entry: JointEntry, kind: JointHandleKind, at: Vector3): void {
    const sprite = new Sprite(new SpriteMaterial({ map: this.texture(kind), transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
    sprite.position.copy(at)
    sprite.layers.set(LAYER_HELPERS)
    sprite.renderOrder = RENDER_ORDER_HELPERS + 13
    sprite.frustumCulled = false
    entry.handles.push(sprite)
    entry.kinds.push(kind)
    entry.world.push(at.clone())
    this.group.add(sprite)
  }

  private draw(entry: JointEntry): void {
    const { place } = entry
    const s = place.settings
    const apart = place.anchor.distanceTo(place.other) > 1e-4
    // What it holds to: a line to the other point (solid for ropes and springs, which are that line).
    if (apart) this.line(entry, [place.anchor, place.other], THEME.warning, 0.9, !(s.kind === 'rope' || s.kind === 'spring'))
    if (place.axis) {
      const a = place.anchor.clone().addScaledVector(place.axis, -AXIS_LENGTH)
      const b = place.anchor.clone().addScaledVector(place.axis, AXIS_LENGTH)
      if (s.kind === 'hinge') {
        this.line(entry, [a, b], THEME.accentHover, 0.9)
        if (s.limits) {
          const center = new Vector3().setFromMatrixPosition(entry.ownerMatrix)
          this.line(entry, limitArc(place.anchor, place.axis, center, s.limits, AXIS_LENGTH), THEME.warning, 0.75)
        }
      } else {
        // A slider: its rail, and the stretch it may slide along.
        this.line(entry, [a, b], THEME.accentHover, 0.5, true)
        if (s.limits) this.line(entry, [place.anchor.clone().addScaledVector(place.axis, s.limits[0]), place.anchor.clone().addScaledVector(place.axis, s.limits[1])], THEME.warning, 0.9)
      }
    }
    this.handle(entry, 'anchor', place.anchor)
    if (apart || !place.otherAuto) this.handle(entry, 'other', place.other)
  }

  private applyStyles(): void {
    for (const entry of this.entries.values()) {
      for (const line of entry.lines) line.visible = !this.captureMode
      entry.handles.forEach((h, i) => {
        h.visible = !this.captureMode
        h.userData.boost = this.hovered?.id === entry.id && this.hovered.handle === i ? 1.25 : 1
      })
    }
  }

  /** Captures (pictures for the AI, thumbnails): nothing of it shows. */
  setCaptureMode(on: boolean): void {
    if (this.captureMode === on) return
    this.captureMode = on
    this.applyStyles()
  }

  /** Keeps the handles a constant size on screen. */
  updateScreenSize(controller: CameraController, viewHeightPx: number): void {
    for (const entry of this.entries.values()) {
      for (const h of entry.handles) h.scale.setScalar(controller.worldPerPixelAt(h.position, viewHeightPx) * HANDLE_PX * ((h.userData.boost as number) ?? 1))
    }
  }

  /** The handle under a CSS-pixel position, if any (the nearest; the object's own point first when they overlap). */
  pick(x: number, y: number, camera: Camera, width: number, height: number): JointHit | null {
    let best: JointHit | null = null
    let bestScore = Infinity
    for (const entry of this.entries.values()) {
      entry.world.forEach((w, i) => {
        _v.copy(w).project(camera)
        if (_v.z < -1 || _v.z > 1) return
        const d = Math.hypot((_v.x * 0.5 + 0.5) * width - x, (-_v.y * 0.5 + 0.5) * height - y)
        if (d > PICK_PX) return
        const score = d + (entry.kinds[i] === 'anchor' ? 0 : 3)
        if (score < bestScore) {
          bestScore = score
          best = { id: entry.id, kind: entry.kinds[i]!, world: w.clone(), handle: i }
        }
      })
    }
    return best
  }

  /** Marks the handle under the pointer (bigger); returns true when that changed. */
  setHovered(hit: { id: string; handle: number } | null): boolean {
    if ((hit?.id ?? null) === (this.hovered?.id ?? null) && (hit?.handle ?? -1) === (this.hovered?.handle ?? -1)) return false
    this.hovered = hit ? { id: hit.id, handle: hit.handle } : null
    this.applyStyles()
    return true
  }

  get hovering(): boolean {
    return this.hovered !== null
  }

  /** True while a selected object shows joint handles. */
  get editing(): boolean {
    return this.entries.size > 0
  }

  /** The matrices a drag of this object's joint works in. */
  frames(id: string): { owner: Matrix4; target: Matrix4 | null; place: JointPlace } | null {
    const entry = this.entries.get(id)
    return entry ? { owner: entry.ownerMatrix.clone(), target: entry.targetMatrix?.clone() ?? null, place: entry.place } : null
  }

  private clear(entry: JointEntry): void {
    for (const line of entry.lines) {
      line.removeFromParent()
      line.geometry.dispose()
      ;(line.material as LineBasicMaterial).dispose()
    }
    for (const h of entry.handles) {
      h.removeFromParent()
      h.material.dispose()
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) this.clear(entry)
    this.entries.clear()
    if (this.textures) for (const t of Object.values(this.textures)) t.dispose()
    this.textures = null
  }
}

// --- dragging ---------------------------------------------------------------------------------

/** A drag on a joint handle, from press to release. */
export interface JointDrag {
  id: string
  kind: JointHandleKind
  start: Vector3
  plane: Plane
  grabOffset: Vector3
  flat: boolean
  vertical: boolean
  moved: boolean
  owner: Matrix4
  /** The other object's matrix (null: the other point is a world point). */
  target: Matrix4 | null
}

export function beginJointDrag(hit: JointHit, frames: { owner: Matrix4; target: Matrix4 | null }, ray: Ray, flat: boolean, vertical: boolean, cameraDirection: Vector3): JointDrag {
  const plane = dragPlane(hit.world, flat, vertical, cameraDirection)
  const grab = ray.intersectPlane(plane, new Vector3())
  return {
    id: hit.id,
    kind: hit.kind,
    start: hit.world.clone(),
    plane,
    grabOffset: grab ? hit.world.clone().sub(grab) : new Vector3(),
    flat,
    vertical: vertical && !flat,
    moved: false,
    owner: frames.owner,
    target: frames.target,
  }
}

/** The joint fields the dragged point sets where the pointer is now; null when the pointer is off the plane. */
export function updateJointDrag(drag: JointDrag, ray: Ray, step: number): Partial<Record<keyof JointComponent, JointPoint>> | null {
  const target = dragTarget(ray, drag.plane, drag.grabOffset, drag.flat, drag.vertical, step, drag.start)
  if (!target) return null
  if (drag.kind === 'anchor') return { anchor: toLocal(target, drag.owner, drag.flat) }
  return { targetAnchor: toLocal(target, drag.target, drag.flat) }
}
