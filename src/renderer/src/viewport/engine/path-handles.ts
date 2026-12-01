/**
 * Paths in the view (shared/path): every Path object's route is drawn as a
 * line, faint until it is selected. A selected Path shows a handle on each
 * of its points, a small "+" halfway along each line (drag it to add a point
 * there) and one past each end of an open path (drag it to make the path
 * longer). Dragging a point moves it with the view's snapping: on the plane
 * in 2D, on the ground plane at its height in 3D (Shift: up and down).
 * Click a point to pick it; Delete removes the picked point. Every drag or
 * click that changes the path is one undo step.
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
  LineLoop,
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
import { pathOf, type PathComponent, type PathPoint } from '@shared/path/format'
import { pathPolyline, type P3 } from '@shared/path/geometry'
import { extendPoint, insertPathPoint, movePathPoint, spanCount, spanMiddle } from '@shared/path/edit'
import type { CameraController } from './cameraController'
import type { SceneSync } from './sceneSync'
import { LAYER_HELPERS, RENDER_ORDER_HELPERS, THEME } from './constants'

// --- pure parts (tested) ----------------------------------------------------------------------

export type PathHandleKind = 'point' | 'insert' | 'extend'

export interface PathHandleSpot {
  kind: PathHandleKind
  /** point: its index; insert / extend: where the new point goes in the list. */
  index: number
  /** Where it is, in the path's own space. */
  local: PathPoint
}

/** Every handle of a path: its points, the "+" halfway along each line, and past each end of an open path. */
export function pathHandleSpots(path: PathComponent, extendStep = 0.6): PathHandleSpot[] {
  const spots: PathHandleSpot[] = path.points.map((p, index) => ({ kind: 'point', index, local: [p[0], p[1], p[2]] }))
  const spans = spanCount(path)
  for (let s = 0; s < spans; s++) spots.push({ kind: 'insert', index: s + 1, local: spanMiddle(path, s) })
  if (!(path.closed && path.points.length > 2) && path.points.length >= 1) {
    const start = extendPoint(path, 'start', extendStep)
    const end = extendPoint(path, 'end', extendStep)
    if (start) spots.push({ kind: 'extend', index: 0, local: start })
    if (end) spots.push({ kind: 'extend', index: path.points.length, local: end })
  }
  return spots
}

/** Pixel radius a handle answers within. */
export const HANDLE_PICK_PX: Record<PathHandleKind, number> = { point: 10, insert: 8, extend: 8 }

/**
 * The handle under a screen position (CSS pixels): the nearest within its
 * radius, points before the "+" handles when they overlap.
 */
export function pickHandleSpot(screen: readonly { kind: PathHandleKind; x: number; y: number }[], x: number, y: number): number {
  let best = -1
  let bestScore = Infinity
  screen.forEach((s, i) => {
    const d = Math.hypot(s.x - x, s.y - y)
    if (d > HANDLE_PICK_PX[s.kind]) return
    const score = d + (s.kind === 'point' ? 0 : 6)
    if (score < bestScore) {
      bestScore = score
      best = i
    }
  })
  return best
}

/**
 * The plane a point is dragged on: the 2D plane (flat view), the ground
 * plane at its height (3D), or an upright plane facing the camera (3D,
 * `vertical`) so the point moves up and down.
 */
export function dragPlane(at: Vector3, flat: boolean, vertical: boolean, cameraDirection: Vector3, out = new Plane()): Plane {
  if (flat) return out.setFromNormalAndCoplanarPoint(new Vector3(0, 0, 1), at)
  if (!vertical) return out.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), at)
  const n = new Vector3(cameraDirection.x, 0, cameraDirection.z)
  if (n.lengthSq() < 1e-8) n.set(0, 0, 1)
  return out.setFromNormalAndCoplanarPoint(n.normalize(), at)
}

/**
 * Where a dragged point goes in world space: the pointer's spot on the drag
 * plane, moved by how far the grab was from the point, snapped to `step`
 * (0: off) on the axes it moves along.
 */
export function dragTarget(ray: Ray, plane: Plane, grabOffset: Vector3, flat: boolean, vertical: boolean, step: number, start: Vector3): Vector3 | null {
  const hit = ray.intersectPlane(plane, new Vector3())
  if (!hit) return null
  hit.add(grabOffset)
  if (vertical && !flat) hit.set(start.x, hit.y, start.z)
  if (step > 0) {
    const snap = (v: number) => Math.round(v / step) * step
    if (flat) hit.set(snap(hit.x), snap(hit.y), start.z)
    else if (vertical) hit.y = snap(hit.y)
    else hit.set(snap(hit.x), start.y, snap(hit.z))
  } else if (flat) hit.z = start.z
  else if (!vertical) hit.y = start.y
  return hit
}

/** Distance from (px, py) to the segment (ax, ay)-(bx, by), in the same units. */
export function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
  return Math.hypot(ax + dx * t - px, ay + dy * t - py)
}

/** A world point brought into a path's own space (its object's inverse world matrix). */
export function toPathSpace(world: Vector3, objectWorld: Matrix4): PathPoint {
  const p = world.clone().applyMatrix4(new Matrix4().copy(objectWorld).invert())
  const tidy = (v: number) => Math.round(v * 1e5) / 1e5
  return [tidy(p.x), tidy(p.y), tidy(p.z)]
}

// --- drawing ----------------------------------------------------------------------------------

const LINE_COLOR = THEME.accent
const FAINT_OPACITY = 0.4

interface PathEntry {
  id: string
  key: string
  line: Line<BufferGeometry, LineBasicMaterial> | null
  handles: Sprite[]
  spots: PathHandleSpot[]
  /** World positions of the handles. */
  world: Vector3[]
  selected: boolean
  matrix: Matrix4
  path: PathComponent
}

function handleTexture(kind: 'point' | 'picked' | 'ghost'): Texture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  if (kind === 'ghost') {
    ctx.beginPath()
    ctx.arc(c, c, size * 0.36, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(19,21,25,0.75)'
    ctx.fill()
    ctx.lineWidth = size * 0.07
    ctx.strokeStyle = THEME.accentHover
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(c - size * 0.17, c)
    ctx.lineTo(c + size * 0.17, c)
    ctx.moveTo(c, c - size * 0.17)
    ctx.lineTo(c, c + size * 0.17)
    ctx.lineWidth = size * 0.08
    ctx.strokeStyle = THEME.fg
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.arc(c, c, size * 0.4, 0, Math.PI * 2)
    ctx.fillStyle = kind === 'picked' ? THEME.accent : THEME.fg
    ctx.fill()
    ctx.lineWidth = size * 0.1
    ctx.strokeStyle = kind === 'picked' ? THEME.fg : THEME.accent
    ctx.stroke()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** Handle sizes on screen (CSS pixels). */
const HANDLE_PX: Record<PathHandleKind, number> = { point: 15, insert: 15, extend: 15 }
/** How far past an end of an open path its "+" sits on screen (CSS pixels). */
const EXTEND_PX = 30

const _v = new Vector3()
const _a = new Vector3()

/** Screen pixels covered by `wpp` meters along `way` from `at` (a view `heightPx` tall). */
function screenLength(camera: Camera, at: Vector3, way: Vector3, wpp: number, heightPx: number): number {
  const cam = camera as Camera & { aspect?: number; left?: number; right?: number; top?: number; bottom?: number }
  const aspect = cam.aspect ?? (cam.right !== undefined ? (cam.right - cam.left!) / Math.max(1e-6, cam.top! - cam.bottom!) : 1)
  _a.copy(at).project(camera)
  _v.copy(at).addScaledVector(way, wpp).project(camera)
  return Math.hypot((_v.x - _a.x) * aspect, _v.y - _a.y) * (heightPx / 2)
}

export class PathLayer {
  readonly group = new Group()
  private readonly entries = new Map<string, PathEntry>()
  private textures: Record<'point' | 'picked' | 'ghost', Texture> | null = null
  private picked: { id: string; index: number } | null = null
  private captureMode = false
  private hoveredHandle: { id: string; spot: number } | null = null

  constructor() {
    this.group.name = 'EditorPaths'
  }

  private texture(kind: 'point' | 'picked' | 'ghost'): Texture {
    this.textures ??= { point: handleTexture('point'), picked: handleTexture('picked'), ghost: handleTexture('ghost') }
    return this.textures[kind]
  }

  /** Rebuilds lines and handles to match the scene (after each sync, selection or picked-point change). */
  sync(scene: SceneSync, doc: SceneDoc | null, selected: readonly string[], picked: { id: string; index: number } | null, locked: (id: string) => boolean): void {
    this.picked = picked
    const alive = new Set<string>()
    const chosen = new Set(selected)
    for (const entity of doc?.entities ?? []) {
      const path = pathOf(entity.components as Record<string, unknown>)
      if (!path) continue
      const view = scene.views.get(entity.id)
      if (!view || !scene.isEffectivelyVisible(entity.id)) continue
      alive.add(entity.id)
      const isSelected = chosen.has(entity.id) && !locked(entity.id)
      view.group.updateWorldMatrix(true, false)
      const matrix = view.group.matrixWorld
      const key = JSON.stringify([path.points, path.closed, path.curve, matrix.elements, isSelected, picked?.id === entity.id ? picked.index : -1])
      let entry = this.entries.get(entity.id)
      if (entry && entry.key === key) continue
      if (!entry) {
        entry = { id: entity.id, key: '', line: null, handles: [], spots: [], world: [], selected: false, matrix: new Matrix4(), path }
        this.entries.set(entity.id, entry)
      }
      entry.key = key
      entry.path = path
      entry.selected = isSelected
      entry.matrix.copy(matrix)
      this.drawLine(entry, path, matrix)
      this.drawHandles(entry, path, matrix)
    }
    for (const [id, entry] of this.entries) {
      if (alive.has(id)) continue
      this.clear(entry)
      this.entries.delete(id)
    }
    this.applyStyles()
  }

  private drawLine(entry: PathEntry, path: PathComponent, matrix: Matrix4): void {
    const { line } = pathPolyline(path)
    const positions: number[] = []
    // A closed path's polyline ends on its first point; LineLoop closes it by itself.
    const loop = path.closed && path.points.length > 2
    const count = loop ? line.length - 1 : line.length
    for (let i = 0; i < count; i++) {
      _v.set(line[i]![0], line[i]![1], line[i]![2]).applyMatrix4(matrix)
      positions.push(_v.x, _v.y, _v.z)
    }
    if (entry.line) {
      entry.line.removeFromParent()
      entry.line.geometry.dispose()
      entry.line.material.dispose()
      entry.line = null
    }
    if (positions.length < 6) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    const material = new LineBasicMaterial({ color: LINE_COLOR, transparent: true, opacity: FAINT_OPACITY, depthTest: false, depthWrite: false, toneMapped: false })
    const object = loop ? new LineLoop(geometry, material) : new Line(geometry, material)
    object.layers.set(LAYER_HELPERS)
    object.renderOrder = RENDER_ORDER_HELPERS + 8
    object.frustumCulled = false
    object.userData.pathOf = entry.id
    entry.line = object
    this.group.add(object)
  }

  private drawHandles(entry: PathEntry, path: PathComponent, matrix: Matrix4): void {
    for (const h of entry.handles) {
      h.removeFromParent()
      h.material.dispose()
    }
    entry.handles = []
    entry.spots = []
    entry.world = []
    if (!entry.selected) return
    entry.spots = pathHandleSpots(path)
    const n = path.points.length
    for (const spot of entry.spots) {
      const world = new Vector3(spot.local[0], spot.local[1], spot.local[2]).applyMatrix4(matrix)
      // The "+" past an end keeps a fixed distance from it on screen (updateScreenSize): its end and way out.
      let anchor: Vector3 | null = null
      let way: Vector3 | null = null
      if (spot.kind === 'extend') {
        const tip = path.points[spot.index === 0 ? 0 : n - 1]!
        anchor = new Vector3(tip[0], tip[1], tip[2]).applyMatrix4(matrix)
        way = world.clone().sub(anchor)
        if (way.lengthSq() < 1e-12) way.set(1, 0, 0)
        way.normalize()
      }
      const isPicked = spot.kind === 'point' && this.picked?.id === entry.id && this.picked.index === spot.index
      const material = new SpriteMaterial({ map: this.texture(spot.kind === 'point' ? (isPicked ? 'picked' : 'point') : 'ghost'), transparent: true, depthTest: false, depthWrite: false, toneMapped: false })
      const sprite = new Sprite(material)
      sprite.position.copy(world)
      sprite.layers.set(LAYER_HELPERS)
      sprite.renderOrder = RENDER_ORDER_HELPERS + (spot.kind === 'point' ? 12 : 11)
      sprite.frustumCulled = false
      sprite.userData.px = HANDLE_PX[spot.kind]
      sprite.userData.anchor = anchor
      sprite.userData.way = way
      entry.handles.push(sprite)
      entry.world.push(world)
      this.group.add(sprite)
    }
  }

  private applyStyles(): void {
    for (const entry of this.entries.values()) {
      if (entry.line) entry.line.material.opacity = entry.selected && !this.captureMode ? 1 : FAINT_OPACITY
      entry.handles.forEach((h, i) => {
        h.visible = !this.captureMode
        const hovered = this.hoveredHandle?.id === entry.id && this.hoveredHandle.spot === i
        h.material.opacity = entry.spots[i]!.kind === 'point' || hovered ? 1 : 0.8
        h.userData.boost = hovered ? 1.2 : 1
      })
    }
  }

  /** Captures (pictures for the AI, thumbnails): the lines stay, faint; no handles. */
  setCaptureMode(on: boolean): void {
    if (this.captureMode === on) return
    this.captureMode = on
    this.applyStyles()
  }

  /** Keeps the handles a constant size on screen. */
  updateScreenSize(controller: CameraController, viewHeightPx: number): void {
    for (const entry of this.entries.values()) {
      entry.handles.forEach((h, i) => {
        const anchor = h.userData.anchor as Vector3 | null
        if (anchor) {
          // EXTEND_PX on screen, however the path runs (towards the camera it is foreshortened).
          const way = h.userData.way as Vector3
          const wpp = controller.worldPerPixelAt(anchor, viewHeightPx)
          const px = screenLength(controller.camera, anchor, way, wpp, viewHeightPx)
          const meters = px > 1e-3 ? Math.min(EXTEND_PX / px, EXTEND_PX * 4) * wpp : EXTEND_PX * wpp
          h.position.copy(anchor).addScaledVector(way, meters)
          entry.world[i]!.copy(h.position)
        }
        const wpp = controller.worldPerPixelAt(h.position, viewHeightPx)
        h.scale.setScalar(wpp * (h.userData.px as number) * ((h.userData.boost as number) ?? 1))
      })
    }
  }

  /** The handle under a CSS-pixel position, if any. */
  pick(x: number, y: number, camera: Camera, width: number, height: number): { id: string; spot: PathHandleSpot; world: Vector3; path: PathComponent; matrix: Matrix4; handle: number } | null {
    const flat: { kind: PathHandleKind; x: number; y: number; entry: PathEntry; i: number }[] = []
    for (const entry of this.entries.values()) {
      if (!entry.selected) continue
      entry.world.forEach((w, i) => {
        _v.copy(w).project(camera)
        if (_v.z < -1 || _v.z > 1) return
        flat.push({ kind: entry.spots[i]!.kind, x: (_v.x * 0.5 + 0.5) * width, y: (-_v.y * 0.5 + 0.5) * height, entry, i })
      })
    }
    const found = pickHandleSpot(flat, x, y)
    if (found < 0) return null
    const { entry, i } = flat[found]!
    const spot = entry.spots[i]!
    const world = entry.world[i]!.clone()
    // A "+" past an end adds its point where it shows now.
    const local = spot.kind === 'extend' ? toPathSpace(world, entry.matrix) : spot.local
    return { id: entry.id, spot: { ...spot, local }, world, path: entry.path, matrix: entry.matrix.clone(), handle: i }
  }

  /** The path whose line is within `radius` pixels of a CSS-pixel position, if any. */
  pickLine(x: number, y: number, camera: Camera, width: number, height: number, radius = 4): string | null {
    let best: string | null = null
    let bestD = radius
    const a = new Vector3()
    const b = new Vector3()
    for (const entry of this.entries.values()) {
      const line = entry.line
      if (!line) continue
      const pos = line.geometry.getAttribute('position')
      const n = pos.count
      const segments = line instanceof LineLoop ? n : n - 1
      for (let i = 0; i < segments; i++) {
        a.fromBufferAttribute(pos, i).project(camera)
        b.fromBufferAttribute(pos, (i + 1) % n).project(camera)
        if (a.z < -1 || a.z > 1 || b.z < -1 || b.z > 1) continue
        const d = segmentDistance(x, y, (a.x * 0.5 + 0.5) * width, (-a.y * 0.5 + 0.5) * height, (b.x * 0.5 + 0.5) * width, (-b.y * 0.5 + 0.5) * height)
        if (d < bestD) {
          bestD = d
          best = entry.id
        }
      }
    }
    return best
  }

  /** Marks the handle under the pointer (bigger); returns true when that changed. */
  setHovered(hit: { id: string; handle: number } | null): boolean {
    const same = (hit?.id ?? null) === (this.hoveredHandle?.id ?? null) && (hit?.handle ?? -1) === (this.hoveredHandle?.spot ?? -1)
    if (same) return false
    this.hoveredHandle = hit ? { id: hit.id, spot: hit.handle } : null
    this.applyStyles()
    return true
  }

  /** A handle is under the pointer. */
  get hovering(): boolean {
    return this.hoveredHandle !== null
  }

  /** True while any selected path shows handles. */
  get editing(): boolean {
    for (const e of this.entries.values()) if (e.selected) return true
    return false
  }

  private clear(entry: PathEntry): void {
    if (entry.line) {
      entry.line.removeFromParent()
      entry.line.geometry.dispose()
      entry.line.material.dispose()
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

/** A drag on a path handle, from press to release. */
export interface PathDrag {
  id: string
  /** The point being moved (after any insert). */
  index: number
  /** The path when the drag started (with the new point, for inserts). */
  base: PathComponent
  matrix: Matrix4
  start: Vector3
  plane: Plane
  grabOffset: Vector3
  label: string
  /** 2D view: moves on the plane. */
  flat: boolean
  /** 3D: moves up and down (Shift when the drag began) instead of along the ground. */
  vertical: boolean
  moved: boolean
  /** It added a point (kept even without moving). */
  added: boolean
}

/** Starts a drag on a picked handle: inserts the new point first for "+" handles. */
export function beginPathDrag(hit: { id: string; spot: PathHandleSpot; world: Vector3; path: PathComponent; matrix: Matrix4 }, ray: Ray, flat: boolean, vertical: boolean, cameraDirection: Vector3): PathDrag {
  const added = hit.spot.kind !== 'point'
  const base = added ? insertPathPoint(hit.path, hit.spot.index, hit.spot.local) : hit.path
  const plane = dragPlane(hit.world, flat, vertical, cameraDirection)
  const grab = ray.intersectPlane(plane, new Vector3())
  return {
    id: hit.id,
    index: hit.spot.index,
    base,
    matrix: hit.matrix,
    start: hit.world.clone(),
    plane,
    grabOffset: grab ? hit.world.clone().sub(grab) : new Vector3(),
    label: added ? 'Add path point' : 'Move path point',
    flat,
    vertical: vertical && !flat,
    moved: false,
    added,
  }
}

/** The path with the dragged point where the pointer is now; null when the pointer is off the plane. */
export function updatePathDrag(drag: PathDrag, ray: Ray, step: number): PathComponent | null {
  const target = dragTarget(ray, drag.plane, drag.grabOffset, drag.flat, drag.vertical, step, drag.start)
  if (!target) return null
  return movePathPoint(drag.base, drag.index, toPathSpace(target, drag.matrix) as P3)
}
